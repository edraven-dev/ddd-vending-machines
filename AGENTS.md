# AGENTS.md

## 0. Subagent Model Selection

Carefully select the model for each subagent based on the complexity, difficulty, and requirements of the assigned task.

- Match capability to complexity: Assign tasks only to models with sufficient reasoning, coding, and problem-solving capabilities to complete them reliably.
- Do not under-provision: Never delegate complex, critical, or difficult work to models that lack the capabilities to handle it.
- Use stronger models when necessary: For tasks requiring deep reasoning, architectural decisions, complex debugging, security analysis, or significant code changes, choose a capable high-performance model.
- Use smaller models appropriately: Reserve less capable or faster models for simple, well-defined, low-risk, and repetitive tasks.
- Consider task requirements: Evaluate the required context window, domain expertise, reasoning depth, and expected output quality before selecting a model.
- Prioritize quality over cost or speed: Do not sacrifice correctness or reliability simply to reduce execution time or model usage.

The goal is to ensure that every subagent has the capabilities necessary to complete its assigned task successfully. Never assign work to a model that is not capable of doing it well

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:

- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:

- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:

- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:

- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:

```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.
