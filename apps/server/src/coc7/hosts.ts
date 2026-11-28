// CoC7's reading of the platform's table host. A scenario has one keeper, `keeperId`: whoever
// started it, or the grantee a "host this table" grant moved it to (`transferHost` in api.ts).
// The platform table record reports `[keeperId]` as the scenario's hosts, so checking the keeper
// is checking `isHost` for this scenario. Only the keeper acts as keeper here; a platform GM who
// is not the keeper observes or plays like anyone else.
export const isKeeper = (s: { keeperId: string }, user: { id: string }) => s.keeperId === user.id;
