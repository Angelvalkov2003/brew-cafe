"use client";

import { useState } from "react";
import { deleteOldOrders } from "../actions";
import { ConfirmButton } from "@/components/admin/confirm-button";
import { formatDateTime } from "@/lib/format";
import type { OldOrders } from "@/lib/types";

export function Cleanup({ old }: { old: OldOrders }) {
  const [deleted, setDeleted] = useState<number | null>(null);
  const period =
    old.oldest && old.newest ? `от ${formatDateTime(old.oldest)} до ${formatDateTime(old.newest)}` : "";
  return (
    <section className="mt-12 border-t border-line pt-6">
      <h2 className="heading text-2xl">Чистене на стари поръчки</h2>
      {deleted !== null && <p role="status" className="mt-2 text-lg text-olive-light">Изтрити поръчки: {deleted}.</p>}
      {old.count === 0 ? (
        <p className="mt-2 text-lg text-muted">Няма поръчки, по-стари от 1 месец.</p>
      ) : (
        <>
          <p className="my-3 text-lg">По-стари от 1 месец: {old.count}, {period}.</p>
          <ConfirmButton
            label="Изтрий поръчките, по-стари от 1 месец"
            title="Изтриване на стари поръчки"
            text={`Ще изтриеш ${old.count} поръчки, ${period}. Не може да се върнат. Менюто не се променя.`}
            confirm="Изтрий"
            action={async () => {
              setDeleted(await deleteOldOrders());
              return null;
            }}
          />
        </>
      )}
    </section>
  );
}
