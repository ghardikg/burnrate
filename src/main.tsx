import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import "@fontsource/nunito/600.css";
import "@fontsource/nunito/700.css";
import "@fontsource/nunito/800.css";
import "@fontsource/nunito/900.css";
import "./styles.css";
import { AppProvider, useApp } from "./store";
import { Layout } from "./Layout";
import { SignIn, ResetPassword } from "./pages/SignIn";
import { Home } from "./pages/Home";
import { Spending } from "./pages/Spending";
import { Activity } from "./pages/Activity";
import { TxnDetail } from "./pages/TxnDetail";
import { Plan } from "./pages/Plan";
import { CardPage } from "./pages/CardPage";
import { Split } from "./pages/Split";
import { Coach } from "./pages/Coach";
import { Settings } from "./pages/Settings";
import { Privacy } from "./pages/Privacy";
import { Spinner } from "./ui";
import { useEffect } from "react";

function ScrollTop() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return null;
}

function Gate({ children }: { children: ReactNode }) {
  const { mode } = useApp();
  if (mode === "loading") return <div style={{ minHeight: "100vh", display: "grid", placeItems: "center" }}><Spinner /></div>;
  if (mode === "signedOut") return <Navigate to="/signin" replace />;
  return <>{children}</>;
}
function SignInRoute() {
  const { mode } = useApp();
  if (mode === "loading") return null;
  if (mode === "user" || mode === "demo") return <Navigate to="/" replace />;
  return <SignIn />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <AppProvider>
        <ScrollTop />
        <Routes>
          <Route path="/signin" element={<SignInRoute />} />
          <Route path="/reset" element={<ResetPassword />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route element={<Gate><Layout /></Gate>}>
            <Route index element={<Home />} />
            <Route path="spending" element={<Spending />} />
            <Route path="activity" element={<Activity />} />
            <Route path="activity/:id" element={<TxnDetail />} />
            <Route path="plan" element={<Plan />} />
            <Route path="plan/card/:id" element={<CardPage />} />
            <Route path="split" element={<Split />} />
            <Route path="coach" element={<Coach />} />
            <Route path="settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </AppProvider>
    </BrowserRouter>
  </StrictMode>,
);
