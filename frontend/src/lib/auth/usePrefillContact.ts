import { useEffect, type RefObject } from 'react';
import { api } from '../api';
import { useCustomerSession } from './useCustomerSession';

/**
 * Fills the name, email and phone inputs of an (uncontrolled) form from the signed-in customer's profile, so they do not
 * retype their own details. Only empty fields are filled, so nothing the person typed is overwritten. A visitor who is
 * not signed in sees empty fields. Inputs are found by their `name` attribute (`name`, `email`, `phone`).
 */
export function usePrefillContact(form: RefObject<HTMLFormElement | null>) {
  const session = useCustomerSession();
  useEffect(() => {
    if (session.state !== 'in') return;
    let live = true;
    api<{ profile: { fullName: string; email: string; phone?: string } | null }>('/me')
      .then((me) => {
        if (!live || !me.profile || !form.current) return;
        for (const [name, value] of [['name', me.profile.fullName], ['email', me.profile.email], ['phone', me.profile.phone]] as const) {
          const input = form.current.elements.namedItem(name);
          if (value && input instanceof HTMLInputElement && !input.value) input.value = value;
        }
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [session.state, form]);
}
