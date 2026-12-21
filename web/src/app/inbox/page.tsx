import { Suspense } from "react";
import { InboxView } from "@/features/inbox";

export default function Page() {
  return (
    <Suspense>
      <InboxView />
    </Suspense>
  );
}
