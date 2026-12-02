# tools/consumer-actions-bump/fleet-pin-gate.mjs

- parseActionsTag · function · L19-L23 — function parseActionsTag(tag)
- compareActionsTags · function · L30-L39 — function compareActionsTags(a, b)
- parseBumpTitleTag · function · L45-L50 — function parseBumpTitleTag(title)
- maxOuterWorkflowPinTag · function · L56-L86 — function maxOuterWorkflowPinTag(workflowsDir)
- walk · function · L63-L82 — function walk(dir)
- buildPhase2PrBody · function · L94-L107 — function buildPhase2PrBody({ tagName, fileRelPaths, totalReplacements })
- buildDispositionCommentBody · function · L117-L148 — function buildDispositionCommentBody({ disposition, targetTag, prTitleTag, maxDevPin, headBranch = "chore/bump-worker-actions-pins", })
