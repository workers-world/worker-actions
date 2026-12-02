# tools/lib/release-merge-guards.mjs

- shouldSkipMergeAsSuccess · function · L28-L37 — function shouldSkipMergeAsSuccess({ state, isDraft } = {})
- parseIsDraft · function · L39-L45 — function parseIsDraft(value)
- isDraftMergeRefusal · function · L47-L49 — function isDraftMergeRefusal(text)
- isNeverSentGithubGraphqlError · function · L55-L63 — function isNeverSentGithubGraphqlError(text)
- isGraphqlTlsHandshakeError · function · L65-L67 — function isGraphqlTlsHandshakeError(text)
- countGraphqlTlsHandshakeInText · function · L69-L72 — function countGraphqlTlsHandshakeInText(text)
- evaluateMergeAttemptFailure · function · L79-L94 — function evaluateMergeAttemptFailure({ attempt, errorText, isDraftRefusal = false, })
- mergeTlsBackoffSecondsBeforeAttempt · function · L96-L99 — function mergeTlsBackoffSecondsBeforeAttempt(attempt)
