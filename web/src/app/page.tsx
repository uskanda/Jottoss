import { Suspense } from "react";
import { HomeView } from "@/features/home";

export default function Page() {
  return (
    <Suspense>
      <HomeView />
    </Suspense>
  );
}
