import type { Metadata } from "next";

// Statement links are private to the member they were sent to.
export const metadata: Metadata = {
  title: "Maintenance statement",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function MemberLinkLayout({ children }: { children: React.ReactNode }) {
  return children;
}
