# tools/consumer-sdk-bump/bump-sdk-consumer.mjs

- buildAuthenticatedRepoUrl · function · L28-L30 — function buildAuthenticatedRepoUrl(repo, ghToken)
- redactSecrets · function · L33-L41 — function redactSecrets(text, secrets)
- formatCmdFailure · function · L43-L47 — function formatCmdFailure(cmd, args, status, err, secretsToRedact = [])
- run · function · L49-L61 — function run(cmd, args, opts = {})
- gh · function · L63-L65 — function gh(args)
- ghJson · function · L67-L69 — function ghJson(args)
- notice · function · L71-L73 — function notice(msg)
- warning · function · L75-L77 — function warning(msg)
- appendSummary · function · L79-L83 — function appendSummary(lines)
- buildNpmrcContent · function · L86-L92 — function buildNpmrcContent()
- bumpSdkConsumerRepo · function · L99-L308 — async function bumpSdkConsumerRepo(repo, packageName, version, options = {})
- main · function · L310-L323 — async function main()
