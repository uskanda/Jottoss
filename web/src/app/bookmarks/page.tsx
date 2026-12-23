import { Suspense } from "react";
import { BookmarksView } from "@/features/bookmarks";

export default function Page() {
  return (
    <Suspense>
      <BookmarksView />
    </Suspense>
  );
}
