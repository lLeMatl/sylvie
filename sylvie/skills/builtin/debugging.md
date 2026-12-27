---
name: systematic-debugging
description: Debug an error or bug in code, fix failing tests (رفع باگ و خطا در کد)
---
1. Reproduce the failure and capture the exact error.
2. Form one hypothesis; find evidence (logs, minimal test) before changing code.
3. Fix the root cause, not the symptom. Add a regression test.
4. Run the whole test suite and report real results only.
