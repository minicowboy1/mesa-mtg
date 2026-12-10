import type { Metadata } from "next";
import { Suspense } from "react";
import { Footer } from "@/components/Footer";
import { Wordmark } from "@/components/home/SiteNav";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = { title: "Entrar" };

export default function LoginPage() {
  return (
    <div className="flex min-h-dvh flex-col">
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-6 px-4 py-10">
        <div className="flex justify-center">
          <Wordmark />
        </div>
        <Suspense fallback={<div className="panel h-72 animate-pulse" />}>
          <LoginForm />
        </Suspense>
      </main>
      <Footer />
    </div>
  );
}
