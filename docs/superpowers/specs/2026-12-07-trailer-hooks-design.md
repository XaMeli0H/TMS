# Trailer hooks on trucks: design

Decisions 495, 496 and 497 (2026-12-07).

## Why

Trailers change often (drop and hook). Today a trailer is given to a **driver** (`equipment_assignments`, asset_type `trailer`), and a truck shows the trailer of its primary driver. This model has two problems:

- A truck without a driver cannot carry a trailer.
- Changing the driver "takes" the trailer away, although it stays on the truck.

The owner chose this model: **the trailer hooks to the truck**. The driver is assigned to the truck, as today. Changing a trailer or a driver should be quick from Fleet and from the cards.

## Goals

- A trailer is hooked to a truck, with history: who, when, and from which truck it was taken.
- At most one trailer is hooked to a truck, and a trailer is hooked to at most one truck.
- Quick actions:
  - **Truck card:** Hook trailer, Change, Unhook. Also Assign driver and Assign co-driver (decision 495), with Release.
  - **Trailer card:** Hook to truck, Change, Unhook. Also Assign driver: the trailer is hooked to that driver's truck (decision 495, trailer side).
  - **Fleet row:** a short "Change trailer" action on the trailer cell for users with edit rights.
- Taking a trailer from another truck needs the same explicit checkbox as a driver take-over: "Take it from truck N".
- Existing data moves by itself in the migration.

## Non-goals

- The trailer is not changed automatically from loads. That is option 3 of decision 497, which can be added later on top of this.
- A load's crew is still picked per load. It only gains a better default.

## Calls I made (the owner can change them)

1. **A new table `truck_trailer_hooks`.**
   - Columns: `truck_id`, `trailer_id`, `started_at`, `ended_at`, `note`, plus the standard org and timestamp columns.
   - Partial unique indexes on the open hook per truck and per trailer.
   - Functions `hook_trailer(...)` and `unhook_trailer(...)` follow the pattern of `assign_equipment` and `release_equipment`, including the locks and the take-over flag.
2. **Rights.**
   - Hooking needs `trucks:edit` plus view on trailers.
   - Assigning a driver keeps `drivers:edit`, as today.
3. **Migration of existing data.**
   - A driver's open trailer assignment becomes a hook on that driver's primary truck, with the same `started_at`. The old row is ended.
   - Changed in review (2026-12-08): the driver's truck in either seat counts, since a team's trailer may have been given to either driver. The hook starts at the later of the assignment's start and the driver's start on that truck, so the history never shows a trailer on a truck before its driver had it. Of two trailers for one truck, the one that came to it last wins.
   - A driver with no truck: the trailer becomes free and shows in the free trailers list. The migration prints the count of such trailers.
4. **The driver card** no longer gives out trailers. It shows the trailer of the driver's truck, read-only, with a link to the truck.
5. **Readers move from the driver to the truck:**
   - the board view;
   - the load crew options (the functions copied in 0008, 0027 and 0031; the latest copy is replaced);
   - the live map unit card;
   - the telematics world (`src/lib/telematics/world.ts`);
   - the free trailers list.
6. **Loads.** When a truck is picked for a load, its hooked trailer is suggested as the default.

## Order

This comes after the Fleet tags plan (Tasks 3–8) and after the per-person card sections (decisions 493 and 494). It gets its own plan.

## Left to the builder

- The exact layout of the Hook and Change dialogs. It reuses the existing assign dialog's look.
- The audit action names, following `equipment_assigned` and `equipment_released`.
