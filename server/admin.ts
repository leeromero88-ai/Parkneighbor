import { getConfig } from "./config";

export function isAdminEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return getConfig().ADMIN_EMAILS.includes(email.toLowerCase());
}
