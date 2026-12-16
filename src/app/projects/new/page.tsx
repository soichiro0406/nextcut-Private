import { redirect } from "next/navigation";
import { getUser } from "@/lib/supabase/server";
import { maxClipBytes } from "@/lib/upload/rules";
import { UploadForm } from "./upload-form";

export default async function NewProjectPage() {
  const { user } = await getUser();
  if (!user) redirect("/login?next=/projects/new");
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">素材から作る</h1>
      <UploadForm maxClipBytes={maxClipBytes()} />
    </div>
  );
}
