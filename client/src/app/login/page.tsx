"use client";

import { useState, useEffect } from "react";
import { Loader2, Zap, Eye, EyeOff } from "lucide-react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { useAuthStore } from "../../store/useAuthStore";
import api from "../../lib/api";

const USERNAME_KEY = "erp_admin_username";

export default function LoginPage() {
  const [savedUsername, setSavedUsername] = useState<string | null>(null); // null = not loaded yet
  const [usernameInput, setUsernameInput] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const { login, isLoading, error } = useAuthStore();

  // Forgot Password State
  const [showForgotModal, setShowForgotModal] = useState(false);
  const [forgotPhone, setForgotPhone] = useState("");
  const [forgotStep, setForgotStep] = useState(1);
  const [forgotOtp, setForgotOtp] = useState("");
  const [forgotNewPassword, setForgotNewPassword] = useState("");
  const [forgotConfirmPassword, setForgotConfirmPassword] = useState("");
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotError, setForgotError] = useState("");
  const [forgotSuccess, setForgotSuccess] = useState("");
  const [showForgotNewPassword, setShowForgotNewPassword] = useState(false);
  const [showForgotConfirmPassword, setShowForgotConfirmPassword] = useState(false);

  useEffect(() => {
    const saved = localStorage.getItem(USERNAME_KEY);
    setSavedUsername(saved ?? ""); // "" means first launch, string means known user
  }, []);

  const handleForgotRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setForgotLoading(true);
    setForgotError("");
    setForgotSuccess("");
    try {
      const res = await api.post("/auth/forgot-password/request", { phone_no: forgotPhone });
      setForgotSuccess(res.data.message);
      setForgotStep(2);
    } catch (err: any) {
      setForgotError(err.response?.data?.detail || err.message || "Failed");
    } finally {
      setForgotLoading(false);
    }
  };

  const handleForgotVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setForgotLoading(true);
    setForgotError("");
    setForgotSuccess("");
    try {
      await api.post("/auth/forgot-password/verify", {
        phone_no: forgotPhone,
        code: forgotOtp,
        new_password: forgotNewPassword,
        confirm_password: forgotConfirmPassword,
      });
      setForgotSuccess("Password reset successfully! You can now log in.");
      setTimeout(() => {
        setShowForgotModal(false);
        setForgotStep(1);
        setForgotPhone("");
        setForgotOtp("");
        setForgotNewPassword("");
        setForgotConfirmPassword("");
        setForgotSuccess("");
        setShowForgotNewPassword(false);
        setShowForgotConfirmPassword(false);
      }, 3000);
    } catch (err: any) {
      setForgotError(err.response?.data?.detail || err.message || "Failed to reset password");
    } finally {
      setForgotLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const uname = savedUsername || usernameInput;
    const success = await login(uname, password);
    if (success) {
      localStorage.setItem(USERNAME_KEY, uname);
      window.location.href = "/";
    }
  };

  // Still loading localStorage
  if (savedUsername === null) return null;

  const isFirstLaunch = savedUsername === "";

  return (
    <div
      className="min-h-screen flex items-center justify-center relative overflow-hidden"
      style={{
        background:
          "linear-gradient(135deg, oklch(0.15 0.02 250) 0%, oklch(0.10 0.01 200) 50%, oklch(0.13 0.03 280) 100%)",
      }}
    >
      <div
        className="absolute top-1/4 left-1/4 w-96 h-96 rounded-full opacity-20 blur-3xl"
        style={{ background: "var(--primary-green)" }}
      />

      <div className="relative z-10 w-full max-w-sm mx-4">
        {/* Logo */}
        <div className="text-center mb-10">
          <div className="inline-flex items-center gap-3 mb-4">
            <div className="p-3 rounded-2xl" style={{ background: "var(--primary-green)" }}>
              <Zap size={28} className="text-white" fill="currentColor" />
            </div>
            <h1 className="text-4xl font-black text-white tracking-tight">RAINBOW</h1>
          </div>
          <p className="text-sm font-bold uppercase tracking-[0.25em] text-white/40">
            Enterprise Resource Planning
          </p>
        </div>

        {/* Card */}
        <div
          className="rounded-2xl border border-white/10 p-8 backdrop-blur-xl"
          style={{ background: "oklch(0.18 0.01 250 / 80%)" }}
        >
          {/* Greeting — shown when username is known */}
          {!isFirstLaunch && (
            <div className="mb-6 text-center">
              <p className="text-2xl font-black text-white">
                Hello, <span style={{ color: "var(--primary-green)" }}>{savedUsername}</span> 👋
              </p>
              <p className="text-xs text-white/40 mt-1">Enter your password to continue</p>
            </div>
          )}

          {isFirstLaunch && (
            <div className="mb-6">
              <p className="text-xl font-black text-white">First time setup</p>
              <p className="text-xs text-white/40 mt-1">Enter your username once — it won&apos;t ask again</p>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Username — only on first ever launch */}
            {isFirstLaunch && (
              <Input
                type="text"
                value={usernameInput}
                onChange={(e) => setUsernameInput(e.target.value)}
                required
                autoFocus
                placeholder="Username"
                className="h-12 bg-white/5 border-white/10 text-white focus:border-[var(--primary-green)]"
              />
            )}

            {/* Password — always shown, auto-focused when username already known */}
            <div className="relative">
              <Input
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoFocus={!isFirstLaunch}
                placeholder="••••••••"
                className="h-14 text-center text-xl tracking-[0.4em] bg-white/5 border-white/10 text-white pr-12 focus:border-[var(--primary-green)]"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-white/40 hover:text-white/70"
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>

            {error && (
              <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/20">
                <p className="text-sm font-bold text-red-400">{error}</p>
              </div>
            )}

            <Button
              type="submit"
              disabled={isLoading || !password || (isFirstLaunch && !usernameInput)}
              className="w-full h-14 text-lg font-black rounded-xl"
              style={{ background: "var(--primary-green)", color: "white" }}
            >
              {isLoading ? <Loader2 className="mr-2 h-5 w-5 animate-spin" /> : "ACCESS SYSTEM"}
            </Button>

            {/* Forgot — no hint, no label. Father knows it's his phone number. */}
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={() => {
                  setShowForgotModal(true);
                  setForgotStep(1);
                  setForgotError("");
                  setForgotSuccess("");
                  setForgotPhone("");
                  setShowForgotNewPassword(false);
                  setShowForgotConfirmPassword(false);
                }}
                className="text-xs font-bold text-white/30 hover:text-[var(--primary-green)] transition-colors"
              >
                Forgot?
              </button>
            </div>
          </form>

          <div className="mt-6 pt-6 border-t border-white/5 text-center">
            <p className="text-[11px] text-white/30 font-mono">
              Rainbow ERP v2.0 • Secured Access Only
            </p>
          </div>
        </div>
      </div>

      {/* Forgot Password Modal */}
      {showForgotModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="bg-[#1a1a1a] rounded-2xl border border-white/10 p-6 w-full max-w-md shadow-2xl">
            <h3 className="text-xl font-black text-white mb-6">Reset Password</h3>

            {forgotError && (
              <div className="mb-4 p-3 rounded-lg bg-red-500/10 border border-red-500/20">
                <p className="text-sm font-bold text-red-400">{forgotError}</p>
              </div>
            )}
            {forgotSuccess && (
              <div className="mb-4 p-3 rounded-lg bg-green-500/10 border border-green-500/20">
                <p className="text-sm font-bold text-green-400">{forgotSuccess}</p>
              </div>
            )}

            {forgotStep === 1 ? (
              <form onSubmit={handleForgotRequest} className="space-y-4">
                {/* Blank — no label, no placeholder. Only father knows. */}
                <Input
                  type="text"
                  value={forgotPhone}
                  onChange={(e) => setForgotPhone(e.target.value)}
                  required
                  placeholder=""
                  autoComplete="off"
                  autoFocus
                  className="bg-white/5 border-white/10 text-white h-12"
                />
                <div className="flex gap-3">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setShowForgotModal(false)}
                    className="flex-1 border-white/10 text-white hover:bg-white/5"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    disabled={forgotLoading || !forgotPhone}
                    className="flex-1"
                    style={{ background: "var(--primary-green)", color: "white" }}
                  >
                    {forgotLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Continue"}
                  </Button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleForgotVerify} className="space-y-4">
                <Input
                  type="text"
                  value={forgotOtp}
                  onChange={(e) => setForgotOtp(e.target.value)}
                  required
                  placeholder="OTP"
                  className="bg-white/5 border-white/10 text-white tracking-widest text-center h-12"
                  maxLength={6}
                />
                <div className="relative">
                  <Input
                    type={showForgotNewPassword ? "text" : "password"}
                    value={forgotNewPassword}
                    onChange={(e) => setForgotNewPassword(e.target.value)}
                    required
                    placeholder="New password"
                    className="bg-white/5 border-white/10 text-white pr-12 h-12"
                    minLength={6}
                  />
                  <button
                    type="button"
                    onClick={() => setShowForgotNewPassword(!showForgotNewPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-white/40 hover:text-white/70"
                  >
                    {showForgotNewPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
                <div className="relative">
                  <Input
                    type={showForgotConfirmPassword ? "text" : "password"}
                    value={forgotConfirmPassword}
                    onChange={(e) => setForgotConfirmPassword(e.target.value)}
                    required
                    placeholder="Confirm new password"
                    className="bg-white/5 border-white/10 text-white pr-12 h-12"
                    minLength={6}
                  />
                  <button
                    type="button"
                    onClick={() => setShowForgotConfirmPassword(!showForgotConfirmPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-white/40 hover:text-white/70"
                  >
                    {showForgotConfirmPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
                <div className="flex gap-3">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => { setShowForgotModal(false); setForgotStep(1); }}
                    className="flex-1 border-white/10 text-white hover:bg-white/5"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    disabled={forgotLoading || !forgotOtp || !forgotNewPassword || !forgotConfirmPassword}
                    className="flex-1"
                    style={{ background: "var(--primary-green)", color: "white" }}
                  >
                    {forgotLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : "Verify & Reset"}
                  </Button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
