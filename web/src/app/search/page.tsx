import { Suspense } from "react";
import { SearchView } from "@/features/search";

export default function Page() {
  return (
    <Suspense>
      <SearchView />
    </Suspense>
  );
}
