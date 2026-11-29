import { MeProvider } from "@/components/account/Me";
import { requireUser } from "../requireUser";

export default async function SignedInOnly({ children }: { children: React.ReactNode }) {
  const { id, name, email, image } = await requireUser("/playback");
  return <MeProvider me={{ id, name, email, image }}>{children}</MeProvider>;
}
