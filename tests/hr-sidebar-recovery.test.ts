import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Children, createElement, isValidElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  SidebarLoadError,
  SidebarPlaceholder,
} from '../src/blocks/hr/hr-sidebar-recovery';

test('company selection recovery copy exists in all supported languages', () => {
  for (const language of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'ta', 'my']) {
    const messages = JSON.parse(
      readFileSync(`messages/${language}.json`, 'utf8')
    );
    assert.ok(messages['hr.recoverCompany']?.trim(), language);
    assert.ok(messages['hr.recoverCompanyHelp']?.trim(), language);
  }
});

test('sidebar failure exposes an accessible retry using existing messages in all eight languages', () => {
  for (const language of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'ta', 'my']) {
    const messages = JSON.parse(
      readFileSync(`messages/${language}.json`, 'utf8')
    );
    const menuLabel = messages['hr.menu'],
      errorLabel = messages['hr.loadError'],
      retryLabel = messages['hr.retry'];
    assert.ok(
      menuLabel && errorLabel && retryLabel,
      `${language} missing recovery copy`
    );
    const html = renderToStaticMarkup(
      createElement(SidebarLoadError, {
        menuLabel,
        errorLabel,
        retryLabel,
        onRetry: () => {},
      })
    );
    assert.match(html, /role="alert"/);
    assert.match(html, /<button/);
    assert.ok(
      html.includes(menuLabel) &&
        html.includes(errorLabel) &&
        html.includes(retryLabel)
    );
    assert.doesNotMatch(html, /<nav/);
  }
});

test('sidebar recovery button invokes the supplied retry', () => {
  let calls = 0;
  const component = SidebarLoadError({
    menuLabel: 'Menu',
    errorLabel: 'Loading failed',
    retryLabel: 'Retry',
    onRetry: () => {
      calls++;
    },
  });
  let action: (() => void) | undefined;
  Children.forEach(component.props.children, (child) => {
    if (isValidElement(child)) {
      const props = child.props as { onClick?: () => void };
      if (props.onClick) action = props.onClick;
    }
  });
  assert.ok(action);
  action();
  assert.equal(calls, 1);
});

test('neutral sidebar placeholders expose only state and safe recovery in all locales', () => {
  for (const locale of ['en', 'zh', 'bn', 'ms', 'th', 'hi', 'ta', 'my']) {
    const m = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8'));
    const props = {
      workspaceLabel: m['hr.workspace'],
      message: m['hr.loading'],
      retryLabel: m['hr.retry'],
      signInLabel: m['hr.signIn'],
      error: false,
    };
    const pending = renderToStaticMarkup(
      createElement(SidebarPlaceholder, props)
    );
    assert.match(pending, /role="status"/);
    assert.doesNotMatch(pending, /<nav|<button/);
    assert.ok(pending.includes(m['hr.loading']));
    const failed = renderToStaticMarkup(
      createElement(SidebarPlaceholder, {
        ...props,
        message: m['hr.loadError'],
        error: true,
        onRetry: () => {},
      })
    );
    assert.match(failed, /role="alert"/);
    assert.match(failed, /<button/);
    assert.match(failed, /text-slate-900/);
    assert.match(failed, /bg-white/);
    assert.ok(failed.includes(m['hr.retry']));
    assert.doesNotMatch(failed, /<nav|tenant-a|company-a/);
    const signedOut = renderToStaticMarkup(
      createElement(SidebarPlaceholder, {
        ...props,
        message: m['hr.signIn'],
        onSignIn: () => {},
      })
    );
    assert.match(signedOut, /<button/);
    assert.match(signedOut, /text-slate-900/);
    assert.doesNotMatch(signedOut, /<nav/);
  }
});
