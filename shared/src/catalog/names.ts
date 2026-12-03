import { Schema, SchemaGetter } from 'effect';
import { clampName, MAX_PLAYER_NAME_LENGTH, MAX_TEAM_NAME_LENGTH } from '../limits.js';

/**
 * Names clamp instead of failing decode: one absurd provider name must not reject a whole
 * sync snapshot or data file, and sessions saved before the bound must still load.
 */
function clampedName(encoded: Schema.String, maximum: number) {
  const clamp = /* @__PURE__ */ SchemaGetter.transform((value: string) => clampName(value, maximum));
  return /* @__PURE__ */ encoded.pipe(/* @__PURE__ */ Schema.decode({ decode: clamp, encode: clamp }));
}
const nonEmpty = /* @__PURE__ */ Schema.makeFilter((value: string) => value.length > 0);
const nonBlank = /* @__PURE__ */ Schema.makeFilter((value: string) => value.trim().length > 0);

export const playerName = /* @__PURE__ */ clampedName(Schema.String, MAX_PLAYER_NAME_LENGTH);
export const nonEmptyPlayerName = /* @__PURE__ */ clampedName(/* @__PURE__ */ Schema.String.check(nonEmpty), MAX_PLAYER_NAME_LENGTH);
export const nonBlankPlayerName = /* @__PURE__ */ clampedName(/* @__PURE__ */ Schema.String.check(nonBlank), MAX_PLAYER_NAME_LENGTH);
export const teamName = /* @__PURE__ */ clampedName(Schema.String, MAX_TEAM_NAME_LENGTH);
export const nonEmptyTeamName = /* @__PURE__ */ clampedName(/* @__PURE__ */ Schema.String.check(nonEmpty), MAX_TEAM_NAME_LENGTH);
