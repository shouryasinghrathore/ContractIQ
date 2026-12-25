import { AuthForm } from '@/components/auth-form';
import { Brand } from '@/components/brand';
import { BookOpen, Fingerprint, TextQuote } from 'lucide-react';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ mode?: string; expired?: string }>;
}) {
  const params = await searchParams;
  return (
    <main className="auth-layout">
      <div className="auth-main">
        <Brand />
        <AuthForm
          mode={params.mode === 'register' ? 'register' : 'login'}
          expired={params.expired === '1'}
        />
      </div>
      <aside className="auth-aside" aria-label="ContractIQ contract review">
        <div className="auth-art" aria-hidden="true">
          <div className="auth-paper auth-paper-back">
            <div />
            <div />
            <div />
          </div>
          <div className="auth-paper auth-paper-front">
            <TextQuote size={29} />
            <div />
            <div />
            <div />
            <div />
            <div />
          </div>
        </div>
        <div className="auth-aside-copy">
          <span className="auth-aside-icon">
            <BookOpen size={17} />
          </span>
          <p>
            Your contracts,
            <br />
            <em>in context.</em>
          </p>
          <span>Find the clause behind every answer.</span>
        </div>
        <div className="auth-aside-foot">
          <Fingerprint size={15} /> Private document workspace
        </div>
      </aside>
    </main>
  );
}
