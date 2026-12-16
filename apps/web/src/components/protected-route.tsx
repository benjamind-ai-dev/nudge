import { useAuth } from "@clerk/clerk-react";
import { Navigate, Outlet } from "react-router";
import { PageLoader } from "./common/page-loader";

export function ProtectedRoute() {
  const { isLoaded, isSignedIn } = useAuth();

  if (!isLoaded) {
    return <PageLoader />;
  }

  if (!isSignedIn) {
    return <Navigate to="/sign-in" replace />;
  }

  return <Outlet />;
}
