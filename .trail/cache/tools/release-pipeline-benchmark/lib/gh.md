# tools/release-pipeline-benchmark/lib/gh.mjs

- resolveToken · function · L8-L15 — function resolveToken()
- token · function · L18-L21 — function token()
- ghFetch · function · L23-L53 — async function ghFetch(path, { method = 'GET' } = {})
- paginate · function · L55-L66 — async function paginate(path, listKey, { perPage = 100, maxPages = 10 } = {})
- getWorkflowId · function · L68-L71 — async function getWorkflowId(repo, workflowFile)
- listWorkflowRuns · function · L73-L94 — async function listWorkflowRuns( repo, workflowFile, { branch, status, event, conclusion, limit = 30 } = {}, )
- getRunJobs · function · L96-L98 — async function getRunJobs(repo, runId)
- listTags · function · L100-L109 — async function listTags(repo, prefix, limit = 15)
- getCommitDate · function · L111-L114 — async function getCommitDate(repo, ref)
- searchCommits · function · L117-L131 — async function searchCommits(repo, needle, { since, limit = 5 } = {})
