import { ArrowLeft } from "lucide-react";
import Link from "next/link";

export function BackLink() {
  return (
    <Link href="/outreach" className="flex w-fit items-center gap-1.5 text-sm text-muted hover:text-foreground">
      <ArrowLeft size={14} /> Outreach
    </Link>
  );
}
