// Call the guest for every outcome. Never infer the meaning of an edit from its label.
export async function evaluateCase(call, scenario) {
  const { mode, base, left, right, settings } = scenario;
  const trace = [];
  async function step(method, args, label) {
    const entry = { method, args, label };
    trace.push(entry);
    try {
      entry.value = await call(method, args);
      return entry.value;
    } catch (e) {
      entry.error = e.message;
      throw e;
    }
  }
  try {
    if (mode === 'api') {
      const value = await step(scenario.method, scenario.args);
      return { trace, status: scenario.method === 'validate' && !value ? 'invalid' : 'ok', value };
    }
    if (!await step('validate', [base, settings], 'Current value')) {
      return { trace, status: 'invalid', message: 'The current value failed validation. Check its format and field settings.' };
    }
    const a = await step('interpret', [base, left, settings], mode === 'merge' ? 'Alice' : 'Intent');
    const first = await step('apply', [base, a], mode === 'merge' ? 'Alice' : 'Next value');
    let value = first, branches;
    if (mode === 'merge') {
      const b = await step('interpret', [base, right, settings], 'Bob');
      const second = await step('apply', [base, b], 'Bob');
      branches = [first, second];
      const decision = await step('merge', [base, [a], [b], settings], 'Decision');
      if (decision?.kind === 'NeedsReview' || decision?.kind === 'Partial') {
        return { trace, status: 'review', message: decision.reason, branches, value: decision };
      }
      if (decision?.kind !== 'Apply' || !Array.isArray(decision.effectiveEdits)) throw Error('Unknown merge result.');
      for (const edit of decision.effectiveEdits) {
        value = await step('apply', [value, edit], 'Merged');
      }
    }
    const valid = await step('validate', [value, settings], 'Result');
    if (!valid) return { trace, status: 'invalid', value, branches, message: 'The resulting value failed validation.' };
    await step('diff', [base, value], 'Snapshot');
    return { trace, status: 'ok', value, branches };
  } catch (error) {
    const method = trace.at(-1)?.method;
    const hint = method === 'interpret' ? ' Check the input and field limits.' : ' Check the arguments in the trace.';
    const message = error.message === 'Type execution failed or exceeded its limits.'
      ? method+' could not finish. The type rejected the call or hit its execution limit.'
      : (method ? method+' failed. ' : '') + error.message + hint;
    return { trace, status: 'error', message };
  }
}
