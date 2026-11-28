import React from 'react';
import { useFlags, useFlagsmith } from 'flagsmith/react';
import { PayPalButton } from './PayPalButton';
import { trackPurchase } from './analytics';

// Experiment: which checkout button converts best?
export function CheckoutButton({ cart, onPay }) {
  const flagsmith = useFlagsmith();
  const { new_dashboard } = useFlags(['new_dashboard']);
  const flag = flagsmith.getExperimentFlag('checkout_button');
  const variant = flag?.value ?? 'control';

  const pay = (method) => {
    trackPurchase(cart.total);
    flagsmith.trackEvent('purchase', { value: cart.total });
    onPay(method);
  };

  if (variant === 'paypal') {
    return (
      <div className="checkout">
        <button onClick={() => pay('card')}>Pay with card</button>
        <PayPalButton amount={cart.total} onApprove={() => pay('paypal')} />
      </div>
    );
  }

  if (variant === 'big_green') {
    return (
      <button className="btn-green btn-xl" onClick={() => pay('card')}>
        Buy now · ${cart.total}
      </button>
    );
  }

  return (
    <button className={new_dashboard.enabled ? 'btn-v2' : 'btn'} onClick={() => pay('card')}>
      Checkout
    </button>
  );
}
