import { notFound } from "next/navigation";
import { historyPreviewEnabled } from "@/lib/chist/server";
import { CertifiedHistory } from "./viewer";

export const dynamic = "force-dynamic";

export default function HistoryPage() {
  if (!historyPreviewEnabled()) notFound();
  return <CertifiedHistory />;
}
