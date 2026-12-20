import Link from "next/link";
import { PageTitle } from "@/components/app/page-title";

export default function NotFound() {
  return (
    <section>
      <PageTitle>見つかりません</PageTitle>
      <p className="text-muted-foreground">この画面はありません。</p>
      <Link href="/" className="inline-flex h-tap items-center text-primary">
        今やるに戻る
      </Link>
    </section>
  );
}
