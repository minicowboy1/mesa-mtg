"use client";

import { useState } from "react";
import { Modal } from "@/components/Modal";
import { InviteCard } from "./InviteCard";

/** Abre el panel para invitar (código, copiar link, WhatsApp, Discord). */
export function ShareButton({ code, className = "" }: { code: string; className?: string }) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button type="button" className={`btn btn-ghost ${className}`} onClick={() => setOpen(true)}>
        Invitar
      </button>
      {open && (
        <Modal title="Invitar a la mesa" onClose={() => setOpen(false)}>
          <InviteCard code={code} compact />
        </Modal>
      )}
    </>
  );
}
