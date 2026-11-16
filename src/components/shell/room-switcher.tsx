"use client";

import { unstable_rethrow } from "next/navigation";
import { useState, useTransition } from "react";
import { Icon } from "@/components/ui/icon";
import { Spinner } from "@/components/ui/spinner";
import { errorCode } from "@/lib/actions/action-error";
import { setActiveOrg } from "@/lib/actions/shell";
import { errorMessage } from "@/lib/errors/messages";
import { roomNameKey, roomTwinLine, sharedRoomNames } from "@/lib/platform/rooms";
import { Menu, MENU_ITEM } from "./menu";

export interface RoomChoice {
  id: string;
  name: string;
  /** Shown under the name only when two listed rooms share it (decision 9): "Central · created Mar 4, 2026". */
  timezone?: string;
  createdAt?: string;
}

/**
 * Active room and the rooms to switch to: the room name under the brand, or
 * an icon button in rail mode, opening the same menu. The server checks the
 * target again (setActiveOrg); this list is only a convenience.
 */
export function RoomSwitcher({ current, rooms }: { current: RoomChoice | null; rooms: RoomChoice[] }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const name = current?.name ?? "Choose a room";
  const shared = sharedRoomNames(rooms);
  const twin = (r: RoomChoice) => (r.timezone && r.createdAt && shared.has(roomNameKey(r.name)) ? roomTwinLine({ timezone: r.timezone, createdAt: r.createdAt }) : null);

  const choose = (id: string) => {
    if (id === current?.id) return;
    setError(null);
    start(async () => {
      try {
        await setActiveOrg(id);
      } catch (e) {
        unstable_rethrow(e);
        setError(errorMessage(errorCode(e)));
      }
    });
  };

  return (
    <div className="px-1.5 pb-2 group-data-[nav=rail]/nav:px-0 group-data-[nav=rail]/nav:pb-1">
      <Menu
        placement="down"
        label={current ? `Room: ${current.name}` : "Room: choose a room"}
        triggerClassName="flex items-center gap-1.5 rounded-small px-1 py-1 text-text2 hover:bg-hover hover:text-text group-data-[nav=rail]/nav:justify-center group-data-[nav=rail]/nav:py-[9px]"
        trigger={
          <>
            <Icon name="building" className="hidden group-data-[nav=rail]/nav:block" />
            <span className="min-w-0 flex-1 truncate group-data-[nav=rail]/nav:hidden">{name}</span>
            {pending ? (
              <Spinner label="Switching room" className="group-data-[nav=rail]/nav:hidden" />
            ) : (
              <Icon name="chevron-down" className="text-muted group-data-[nav=rail]/nav:hidden" />
            )}
          </>
        }
      >
        <div className="px-2.5 pt-1.5 pb-1 text-label uppercase tracking-[.06em] text-muted">Rooms</div>
        {rooms.map((r) => (
          <button key={r.id} type="button" className={MENU_ITEM} aria-current={r.id === current?.id ? "true" : undefined} onClick={() => choose(r.id)} disabled={pending}>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate">{r.name}</span>
              {twin(r) ? <span className="truncate text-secondary text-muted">{twin(r)}</span> : null}
            </span>
            {r.id === current?.id ? <Icon name="check" /> : null}
          </button>
        ))}
      </Menu>
      {error ? (
        <p role="alert" className="m-0 px-1 pt-1 text-secondary text-bad group-data-[nav=rail]/nav:sr-only">
          {error}
        </p>
      ) : null}
    </div>
  );
}
