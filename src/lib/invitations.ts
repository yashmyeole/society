import { deleteApp, initializeApp } from "firebase/app";
import {
  createUserWithEmailAndPassword,
  inMemoryPersistence,
  initializeAuth,
  sendPasswordResetEmail,
  signOut,
} from "firebase/auth";
import { firebaseConfig } from "@/lib/firebase";

/**
 * Accounts are made by invitation only: nobody signs up on their own. The
 * admin enters an e-mail; this makes the account with a password nobody
 * knows and has Firebase e-mail a link to set one. Only the owner of that
 * inbox gets the link. An account made any other way opens nothing: the
 * database rules give access only through a society's invitation or a
 * member's published statement.
 */

export type InvitationResult = "created" | "existing";

const errorCode = (error: unknown) =>
  typeof error === "object" && error !== null && "code" in error ? String((error as { code?: unknown }).code) : "";

/** A password nobody knows, replaced by the invitee's own. */
function throwawayPassword(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return `${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}Aa1!`;
}

/**
 * Makes the account (unless there is one) and e-mails the link to set its
 * password. A second Firebase app instance does it, so the admin stays
 * signed in as themselves. "existing": they already had an account; the
 * link lets them set a new password if they need one.
 */
export async function sendInvitation(email: string, continueUrl?: string): Promise<InvitationResult> {
  const app = initializeApp(firebaseConfig, `invite-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  try {
    const auth = initializeAuth(app, { persistence: inMemoryPersistence });
    let result: InvitationResult = "created";
    try {
      await createUserWithEmailAndPassword(auth, email, throwawayPassword());
    } catch (error) {
      if (errorCode(error) !== "auth/email-already-in-use") throw error;
      result = "existing";
    }
    await signOut(auth).catch(() => undefined);
    try {
      await sendPasswordResetEmail(auth, email, continueUrl ? { url: continueUrl } : undefined);
    } catch (error) {
      // The app's address isn't in Firebase's authorized domains: send the
      // link without the "Continue" button back to the app.
      if (!continueUrl || !/continue-uri/.test(errorCode(error))) throw error;
      await sendPasswordResetEmail(auth, email);
    }
    return result;
  } finally {
    await deleteApp(app).catch(() => undefined);
  }
}

/** Where the e-mail's "Continue" button leads once the password is set. */
export const invitationContinueUrl = () =>
  typeof window === "undefined" ? undefined : `${window.location.origin}/login`;

/** A sentence for a failed invitation. */
export function invitationErrorMessage(error: unknown): string {
  switch (errorCode(error)) {
    case "auth/invalid-email":
      return "That e-mail address isn't valid.";
    case "auth/too-many-requests":
    case "auth/quota-exceeded":
      return "Firebase is refusing more e-mails for now (it allows about 150 a day). Try again tomorrow.";
    case "auth/network-request-failed":
      return "Can't reach the server. Check your internet connection.";
    case "auth/operation-not-allowed":
      return "E-mail and password sign-in is turned off in Firebase (Authentication → Sign-in method).";
    case "auth/admin-restricted-operation":
      return "Firebase doesn't allow new accounts (Authentication → Settings → User actions). Turn account creation back on, or add the person in the Firebase console.";
    default:
      return `Couldn't send the invitation${errorCode(error) ? ` (${errorCode(error)})` : ""}. Try again.`;
  }
}
