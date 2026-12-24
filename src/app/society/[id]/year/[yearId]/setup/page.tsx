import { redirect } from "next/navigation";

/** Setup is now two tabs, "Last year's figures" and "Income & expense heads": old links and bookmarks go on. */
export default async function SetupPage({ params }: { params: Promise<{ id: string; yearId: string }> }) {
  const { id, yearId } = await params;
  redirect(`/society/${id}/year/${yearId}/last-year`);
}
