"use client";
import { PageHeader } from "@/components/ui";
import { ChangePasswordForm } from "@/components/ChangePasswordForm";
import { DisplayNameForm } from "@/components/DisplayNameForm";

export default function SettingsPage() {
  return (
    <>
      <PageHeader title="Settings" />
      <div className="space-y-6">
        <DisplayNameForm />
        <ChangePasswordForm />
      </div>
    </>
  );
}
