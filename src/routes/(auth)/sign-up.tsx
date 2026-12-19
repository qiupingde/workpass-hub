import { createFileRoute, redirect } from '@tanstack/react-router';

// There is no public sign-up. The platform administrator creates each company
// and its first admin; company admins create staff accounts; employees sign in
// with the employee number HR issued. Old links land on the sign-in page
// (`to` keeps the locale prefix; a raw href would drop it).
export const Route = createFileRoute('/(auth)/sign-up')({
  beforeLoad: ({ location }) => {
    const callbackUrl = new URLSearchParams(location.searchStr).get(
      'callbackUrl'
    );
    throw redirect({
      to: '/sign-in',
      search: (callbackUrl ? { callbackUrl } : {}) as never,
    });
  },
});
