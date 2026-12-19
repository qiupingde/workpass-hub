import { useEffect, useRef, useState } from 'react';
import { useForm, useStore } from '@tanstack/react-form';
import { z } from 'zod';

import type {
  WorkQuantityAdjustmentDefinition,
  WorkQuantityAdjustmentPolicy,
  WorkQuantityAllowanceDefinition,
  WorkQuantityAllowancePolicy,
  WorkQuantityConfiguration,
  WorkQuantityPolicyKind,
  WorkQuantityPolicyTestResult,
} from '@/config/hr/work-quantities';
import { apiPost } from '@/lib/api-client';
import { Button } from '@/components/ui/button';

import { AdjustmentFields } from './adjustment-fields';
import { AllowanceFields } from './allowance-fields';
import { ErrorNotice, Notice, qt } from './common';
import { DefinitionHeader } from './editor-fields';
import { emptyAdjustment, emptyAllowance, finiteInputs } from './editor-model';
import { PolicyTestResult } from './policy-test';
import {
  useQuantityReadGuard,
  useQuantityWrite,
  type QuantityContext,
} from './use-quantities';

type Definition =
  | WorkQuantityAdjustmentDefinition
  | WorkQuantityAllowanceDefinition;
type Policy = WorkQuantityAdjustmentPolicy | WorkQuantityAllowancePolicy;
export function PolicyEditor({
  ctx,
  kind,
  policy,
  configuration,
  onSaved,
  onClose,
}: {
  ctx: QuantityContext;
  kind: WorkQuantityPolicyKind;
  policy: Policy | null;
  configuration: WorkQuantityConfiguration;
  onSaved: (id: string) => void;
  onClose: () => void;
}) {
  const guardRead = useQuantityReadGuard(ctx);
  const op = useQuantityWrite(),
    alive = useRef(true),
    controller = useRef<AbortController | null>(null);
  const date = new Intl.DateTimeFormat('en-CA', {
    timeZone: configuration.timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const [error, setError] = useState<Error | null>(null),
    [testing, setTesting] = useState(false),
    [test, setTest] = useState<{
      signature: string;
      result: WorkQuantityPolicyTestResult;
    } | null>(null);
  const form = useForm({
    defaultValues: {
      definition: structuredClone(
        policy?.definition ??
          (kind === 'adjustment' ? emptyAdjustment(date) : emptyAllowance(date))
      ) as Definition,
    },
    validators: {
      onSubmit: z.object({
        definition: z.custom<Definition>(finiteInputs, qt('invalidNumber')),
      }),
    },
    onSubmit: async ({ value }) => {
      setError(null);
      try {
        const result = await op.run(
          kind === 'adjustment'
            ? 'adjustmentPolicy.save'
            : 'allowancePolicy.save',
          {
            ...(policy ? { id: policy.id, version: policy.version } : {}),
            definition: value.definition,
          }
        );
        if (alive.current) onSaved(result.id);
      } catch (e) {
        if (alive.current)
          setError(e instanceof Error ? e : Error(qt('requestFailed')));
      }
    },
  });
  const definition = useStore(form.store, (s) => s.values.definition),
    signature = JSON.stringify(definition);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      controller.current?.abort();
    };
  }, []);
  const update = (value: Definition) => {
    form.setFieldValue('definition', value);
    setError(null);
  };
  const testPolicy = async () => {
    if (!finiteInputs(definition)) {
      setError(Error(qt('invalidNumber')));
      return;
    }
    setTesting(true);
    setError(null);
    controller.current?.abort();
    const c = new AbortController();
    controller.current = c;
    try {
      const result = await apiPost<WorkQuantityPolicyTestResult>(
        '/api/hr/work-quantities',
        {
          companyId: ctx.companyId,
          action: 'policy.test',
          data: { kind, definition },
        },
        { signal: c.signal }
      );
      if (alive.current && !c.signal.aborted) setTest({ signature, result });
    } catch (e) {
      if (alive.current && !c.signal.aborted) guardRead(e);
      if (alive.current && !c.signal.aborted)
        setError(e instanceof Error ? e : Error(qt('requestFailed')));
    } finally {
      if (alive.current) setTesting(false);
    }
  };
  return (
    <form
      className="space-y-5 rounded-xl border p-5"
      onSubmit={(e) => {
        e.preventDefault();
        void form.handleSubmit();
      }}
    >
      <h3 className="text-xl font-semibold">
        {qt(policy?.status === 'published' ? 'newRevision' : 'editDraft')}
      </h3>
      {policy?.status === 'published' && (
        <Notice>{qt('newRevisionHelp')}</Notice>
      )}
      <fieldset className="space-y-5" disabled={op.busy || op.unresolved}>
        <DefinitionHeader
          value={definition}
          existing={!!policy}
          onChange={update}
        />
        {kind === 'adjustment' ? (
          <AdjustmentFields
            value={definition as WorkQuantityAdjustmentDefinition}
            onChange={update}
            maxSteps={configuration.limits.maxSteps}
            maxExamples={configuration.limits.maxExamples}
          />
        ) : (
          <AllowanceFields
            value={definition as WorkQuantityAllowanceDefinition}
            onChange={update}
            maxExamples={configuration.limits.maxExamples}
          />
        )}
      </fieldset>
      <ErrorNotice error={error} />
      {test && test.signature === signature && (
        <PolicyTestResult result={test.result} />
      )}
      {test && test.signature !== signature && (
        <Notice>{qt('examplesChanged')}</Notice>
      )}
      <div className="flex flex-wrap gap-3">
        <Button
          type="button"
          variant="outline"
          disabled={testing || op.busy || op.unresolved}
          onClick={() => void testPolicy()}
        >
          {qt(testing ? 'testing' : 'testExamples')}
        </Button>
        <Button
          type="submit"
          disabled={op.busy || op.unresolved || !finiteInputs(definition)}
        >
          {qt('saveDraft')}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={op.busy}
          onClick={onClose}
        >
          {qt('close')}
        </Button>
      </div>
    </form>
  );
}
