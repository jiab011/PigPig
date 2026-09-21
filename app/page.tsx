import InterviewApp from './interview-app';
import AuthGate from './auth-gate';
export default function Page() { return <AuthGate><InterviewApp /></AuthGate>; }
