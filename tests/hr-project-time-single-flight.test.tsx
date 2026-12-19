import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { useProjectTimeSingleFlight } from '../src/blocks/hr/workspace/project-time-allocation';

test('project time save ignores overlapping requests and permits a later retry', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  let requests = 0;
  let finish!: () => void;
  const response = new Promise<void>((resolve) => {
    finish = resolve;
  });
  function Form() {
    const singleFlight = useProjectTimeSingleFlight();
    return (
      <button
        onClick={() =>
          void singleFlight(async () => {
            requests++;
            await response;
          })
        }
      >
        Save
      </button>
    );
  }
  let renderer: ReactTestRenderer | undefined;
  try {
    await act(async () => {
      renderer = create(<Form />);
    });
    const click = renderer!.root.findByType('button').props.onClick;
    await act(async () => {
      click();
      click();
    });
    assert.equal(requests, 1);
    await act(async () => {
      finish();
      await response;
    });
    await act(async () => {
      click();
    });
    assert.equal(requests, 2);
  } finally {
    await act(async () => renderer?.unmount());
  }
});
