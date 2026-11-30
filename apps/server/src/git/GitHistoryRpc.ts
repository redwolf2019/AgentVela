import * as Effect from "effect/Effect";
import * as GitHistory from "./GitHistory.ts";

export const handlers = Effect.gen(function* () {
  const history = yield* GitHistory.GitHistory;
  return {
    "git.history.repository": history.repository,
    "git.history.log": history.log,
    "git.history.detail": history.detail,
    "git.history.diff": history.diff,
    "git.history.fetch": history.fetch,
  };
});
