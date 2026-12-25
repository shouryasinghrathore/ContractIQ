import { Layers2 } from 'lucide-react';

export function Mark({ className = '' }: { className?: string }) {
  return (
    <span aria-hidden="true" className={'brand-mark ' + className}>
      <Layers2 size={21} strokeWidth={1.7} />
    </span>
  );
}

export function Brand() {
  return (
    <div className="brand">
      <Mark />
      <span>
        Contract<span className="brand-iq">IQ</span>
      </span>
    </div>
  );
}
