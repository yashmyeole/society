// E-mail addresses as database keys. Kept apart from access.ts (which loads
// Firebase) so code without a database connection can use them.

/** An email as a database key: lower case, "." -> "," (keys can't hold "."). */
export function emailKey(email?: string | null): string {
  return (email || "").trim().toLowerCase().replace(/\./g, ",");
}

/** Plain addresses only: the characters Firebase keys forbid are refused. */
export function isShareableEmail(email: string): boolean {
  return /^[^\s@#$[\]/]+@[^\s@#$[\]/]+\.[^\s@#$[\]/]+$/.test(email.trim());
}
