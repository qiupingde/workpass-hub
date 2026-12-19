import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, create } from 'react-test-renderer';

import { useProjectTimeBeforeUnload } from '../src/blocks/hr/workspace/project-time-allocation';

test('only an open, changed project allocation requests an unload warning', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const originalWindow = (globalThis as any).window;
  const windowStub = new EventTarget();
  (globalThis as any).window = windowStub;
  function Probe({ active }: { active: boolean }) {
    useProjectTimeBeforeUnload(active);
    return null;
  }
  const event = () => new Event('beforeunload', { cancelable: true });
  let renderer: ReturnType<typeof create> | undefined;
  try {
    await act(() => {
      renderer = create(<Probe active={false} />);
    });
    assert.equal(windowStub.dispatchEvent(event()), true);
    await act(() => renderer!.update(<Probe active />));
    assert.equal(windowStub.dispatchEvent(event()), false);
    await act(() => renderer!.update(<Probe active={false} />));
    assert.equal(windowStub.dispatchEvent(event()), true);
    await act(() => renderer!.update(<Probe active />));
    await act(() => renderer!.unmount());
    assert.equal(windowStub.dispatchEvent(event()), true);
  } finally {
    (globalThis as any).window = originalWindow;
  }
});
