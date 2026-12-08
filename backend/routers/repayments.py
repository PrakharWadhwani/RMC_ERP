import datetime
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
import models, database, schemas, auth

router = APIRouter(prefix="/repayments", tags=["repayments"])


def _resolve_split(
    amount: Optional[float],
    payment_mode: Optional[str],
    cash_amount: Optional[float],
    online_amount: Optional[float],
):
    if cash_amount is not None or online_amount is not None:
        cash_val = round(max(0.0, float(cash_amount or 0.0)), 2)
        online_val = round(max(0.0, float(online_amount or 0.0)), 2)
        total_val = round(cash_val + online_val, 2)
        if cash_val > 0 and online_val > 0:
            mode = "MIXED"
        elif online_val > 0:
            mode = "ONLINE"
        elif cash_val > 0:
            mode = "CASH"
        else:
            mode = (payment_mode or "CASH").upper()
        return total_val, cash_val, online_val, mode

    mode = (payment_mode or "CASH").upper()
    total_val = round(max(0.0, float(amount or 0.0)), 2)
    if mode == "ONLINE":
        return total_val, 0.0, total_val, "ONLINE"
    return total_val, total_val, 0.0, "CASH"


def _parse_date(date_str: Optional[str]) -> datetime.datetime:
    if date_str and date_str.strip():
        try:
            if "T" in date_str:
                return datetime.datetime.fromisoformat(date_str.replace("Z", "+00:00")).replace(tzinfo=None)
            return datetime.datetime.strptime(date_str.strip(), "%Y-%m-%d")
        except Exception:
            pass
    return datetime.datetime.utcnow()


def _get_or_init_balance(db: Session) -> models.SystemBalance:
    bal = db.query(models.SystemBalance).first()
    if not bal:
        bal = models.SystemBalance(cash_balance=0.0, bank_balance=0.0)
        db.add(bal)
        db.flush()
    return bal


def serialize_repayment(rep: models.DebtRepayment) -> dict:
    return {
        "id": rep.id,
        "stakeholder_id": rep.stakeholder_id,
        "stakeholder_name": rep.stakeholder.name if rep.stakeholder else "Unknown",
        "stakeholder_type": rep.stakeholder.type if rep.stakeholder else None,
        "user_id": rep.user_id,
        "direction": rep.direction,
        "amount": round(rep.amount or 0.0, 2),
        "cash_amount": round(rep.cash_amount or 0.0, 2),
        "online_amount": round(rep.online_amount or 0.0, 2),
        "payment_mode": rep.payment_mode,
        "balance_before": round(rep.balance_before or 0.0, 2),
        "balance_after": round(rep.balance_after or 0.0, 2),
        "note": rep.note,
        "created_at": rep.created_at,
    }


@router.post("/")
def record_repayment(
    payload: schemas.DebtRepaymentCreate,
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user),
):
    stakeholder = db.query(models.Stakeholder).filter(
        models.Stakeholder.id == payload.stakeholder_id
    ).first()
    if not stakeholder:
        raise HTTPException(status_code=404, detail="Customer or Vendor not found.")

    total_amt, cash_amt, online_amt, mode = _resolve_split(
        payload.amount,
        payload.payment_mode,
        payload.cash_amount,
        payload.online_amount,
    )
    if total_amt <= 0:
        raise HTTPException(status_code=400, detail="Repayment amount must be greater than 0.")

    sys_bal = _get_or_init_balance(db)
    parsed_date = _parse_date(payload.repayment_date)

    if stakeholder.type == "CUSTOMER":
        if stakeholder.balance <= 0:
            raise HTTPException(status_code=400, detail="This customer has no pending debt to repay.")
        if total_amt > stakeholder.balance + 0.01:
            raise HTTPException(
                status_code=400,
                detail=f"Repayment (₹{total_amt:,.2f}) exceeds pending debt (₹{stakeholder.balance:,.2f}).",
            )
        bal_before = round(float(stakeholder.balance), 2)
        new_bal = round(max(0.0, stakeholder.balance - total_amt), 2)
        if new_bal < 0.01:
            new_bal = 0.0
        stakeholder.balance = new_bal
        bal_after = new_bal
        direction = "RECEIVABLE_REPAID"
        sys_bal.cash_balance += cash_amt
        sys_bal.bank_balance += online_amt
    elif stakeholder.type == "VENDOR":
        if stakeholder.balance >= 0:
            raise HTTPException(status_code=400, detail="You do not owe any pending debt to this vendor.")
        owed = abs(float(stakeholder.balance))
        if total_amt > owed + 0.01:
            raise HTTPException(
                status_code=400,
                detail=f"Repayment (₹{total_amt:,.2f}) exceeds amount owed to vendor (₹{owed:,.2f}).",
            )
        bal_before = round(owed, 2)
        new_owed = round(max(0.0, owed - total_amt), 2)
        if new_owed < 0.01:
            new_owed = 0.0
        stakeholder.balance = -new_owed if new_owed > 0 else 0.0
        bal_after = new_owed
        direction = "PAYABLE_REPAID"
        sys_bal.cash_balance -= cash_amt
        sys_bal.bank_balance -= online_amt
    else:
        raise HTTPException(status_code=400, detail="Unsupported stakeholder type.")

    repayment = models.DebtRepayment(
        stakeholder_id=stakeholder.id,
        user_id=current_user.id,
        direction=direction,
        amount=total_amt,
        cash_amount=cash_amt,
        online_amount=online_amt,
        payment_mode=mode,
        balance_before=bal_before,
        balance_after=bal_after,
        note=payload.note.strip() if payload.note and payload.note.strip() else None,
        created_at=parsed_date,
    )
    db.add(repayment)
    db.commit()
    db.refresh(repayment)

    return {
        "message": "Debt repayment recorded successfully",
        "repayment": serialize_repayment(repayment),
        "updated_balance": stakeholder.balance,
    }


@router.get("/")
def list_repayments(
    stakeholder_id: Optional[int] = Query(None),
    stakeholder_type: Optional[str] = Query(None),
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user),
):
    query = db.query(models.DebtRepayment).join(models.Stakeholder)
    if stakeholder_id is not None:
        query = query.filter(models.DebtRepayment.stakeholder_id == stakeholder_id)
    if stakeholder_type and stakeholder_type.upper() in ("CUSTOMER", "VENDOR"):
        query = query.filter(models.Stakeholder.type == stakeholder_type.upper())

    rows = query.order_by(models.DebtRepayment.created_at.desc(), models.DebtRepayment.id.desc()).all()

    total_customer_repaid = sum(r.amount for r in rows if r.direction == "RECEIVABLE_REPAID")
    total_vendor_repaid = sum(r.amount for r in rows if r.direction == "PAYABLE_REPAID")
    total_cash = sum(r.cash_amount or 0.0 for r in rows)
    total_online = sum(r.online_amount or 0.0 for r in rows)

    return {
        "summary": {
            "count": len(rows),
            "total_repaid": round(total_customer_repaid + total_vendor_repaid, 2),
            "total_customer_repaid": round(total_customer_repaid, 2),
            "total_vendor_repaid": round(total_vendor_repaid, 2),
            "total_cash": round(total_cash, 2),
            "total_online": round(total_online, 2),
        },
        "repayments": [serialize_repayment(r) for r in rows],
    }


@router.put("/{repayment_id}")
def update_repayment(
    repayment_id: int,
    payload: schemas.DebtRepaymentUpdate,
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user),
):
    rep = db.query(models.DebtRepayment).filter(models.DebtRepayment.id == repayment_id).first()
    if not rep:
        raise HTTPException(status_code=404, detail="Repayment record not found.")

    stakeholder = rep.stakeholder
    sys_bal = _get_or_init_balance(db)

    old_amt = float(rep.amount or 0.0)
    old_cash = float(rep.cash_amount or 0.0)
    old_online = float(rep.online_amount or 0.0)

    # Reverse old effect first
    if stakeholder:
        if stakeholder.type == "CUSTOMER":
            stakeholder.balance = round(stakeholder.balance + old_amt, 2)
            sys_bal.cash_balance -= old_cash
            sys_bal.bank_balance -= old_online
        elif stakeholder.type == "VENDOR":
            stakeholder.balance = round(stakeholder.balance - old_amt, 2)
            sys_bal.cash_balance += old_cash
            sys_bal.bank_balance += old_online

    # Resolve new split
    new_amt, new_cash, new_online, new_mode = _resolve_split(
        payload.amount if payload.amount is not None else old_amt,
        payload.payment_mode or rep.payment_mode,
        payload.cash_amount if payload.cash_amount is not None else (
            old_cash if payload.online_amount is not None else None
        ),
        payload.online_amount if payload.online_amount is not None else (
            old_online if payload.cash_amount is not None else None
        ),
    )

    if new_amt <= 0:
        db.rollback()
        raise HTTPException(status_code=400, detail="Repayment amount must be greater than 0.")

    if stakeholder:
        if stakeholder.type == "CUSTOMER":
            if new_amt > stakeholder.balance + 0.01:
                db.rollback()
                raise HTTPException(
                    status_code=400,
                    detail=f"Updated repayment (₹{new_amt:,.2f}) exceeds debt (₹{stakeholder.balance:,.2f}).",
                )
            rep.balance_before = round(stakeholder.balance, 2)
            new_bal = round(max(0.0, stakeholder.balance - new_amt), 2)
            if new_bal < 0.01:
                new_bal = 0.0
            stakeholder.balance = new_bal
            rep.balance_after = new_bal
            sys_bal.cash_balance += new_cash
            sys_bal.bank_balance += new_online
        elif stakeholder.type == "VENDOR":
            owed = abs(float(stakeholder.balance))
            if new_amt > owed + 0.01:
                db.rollback()
                raise HTTPException(
                    status_code=400,
                    detail=f"Updated repayment (₹{new_amt:,.2f}) exceeds vendor debt (₹{owed:,.2f}).",
                )
            rep.balance_before = round(owed, 2)
            new_owed = round(max(0.0, owed - new_amt), 2)
            if new_owed < 0.01:
                new_owed = 0.0
            stakeholder.balance = -new_owed if new_owed > 0 else 0.0
            rep.balance_after = new_owed
            sys_bal.cash_balance -= new_cash
            sys_bal.bank_balance -= new_online

    rep.amount = new_amt
    rep.cash_amount = new_cash
    rep.online_amount = new_online
    rep.payment_mode = new_mode
    if payload.note is not None:
        rep.note = payload.note.strip() or None
    if payload.repayment_date is not None and payload.repayment_date.strip():
        rep.created_at = _parse_date(payload.repayment_date)

    db.commit()
    db.refresh(rep)
    return {
        "message": "Repayment updated successfully",
        "repayment": serialize_repayment(rep),
        "updated_balance": stakeholder.balance if stakeholder else 0.0,
    }


@router.delete("/{repayment_id}")
def delete_repayment(
    repayment_id: int,
    db: Session = Depends(database.get_db),
    current_user: models.User = Depends(auth.get_current_user),
):
    rep = db.query(models.DebtRepayment).filter(models.DebtRepayment.id == repayment_id).first()
    if not rep:
        raise HTTPException(status_code=404, detail="Repayment record not found.")

    stakeholder = rep.stakeholder
    sys_bal = _get_or_init_balance(db)
    amt = float(rep.amount or 0.0)
    cash_amt = float(rep.cash_amount or 0.0)
    online_amt = float(rep.online_amount or 0.0)

    if stakeholder:
        if stakeholder.type == "CUSTOMER":
            stakeholder.balance = round(stakeholder.balance + amt, 2)
            sys_bal.cash_balance -= cash_amt
            sys_bal.bank_balance -= online_amt
        elif stakeholder.type == "VENDOR":
            stakeholder.balance = round(stakeholder.balance - amt, 2)
            sys_bal.cash_balance += cash_amt
            sys_bal.bank_balance += online_amt

    db.delete(rep)
    db.commit()
    return {
        "message": "Repayment deleted and balances reversed",
        "updated_balance": stakeholder.balance if stakeholder else 0.0,
    }
