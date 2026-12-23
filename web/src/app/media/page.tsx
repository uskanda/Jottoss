import { Suspense } from "react";
import { MediaView } from "@/features/media";

export default function Page() {
  return (
    <Suspense>
      <MediaView />
    </Suspense>
  );
}
