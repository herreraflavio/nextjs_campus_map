import { signIn } from "next-auth/react";

// Both the full-page forms and the map panel use the same credentials flow.
// Callers choose where to go after a successful sign-in.
export async function authenticate(email: string, password: string, register = false) {
  if (register) {
    const response = await fetch("/api/auth/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      throw new Error(data?.message || "Registration failed.");
    }
  }
  const result = await signIn("credentials", { email, password, redirect: false });
  if (!result?.ok || result.error) {
    throw new Error(register ? "Account created. Please sign in." : "Invalid email or password.");
  }
}
