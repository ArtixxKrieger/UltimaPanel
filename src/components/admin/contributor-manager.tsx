"use client";

import { Image as ImageIcon, Loader2, RefreshCw, UserPlus } from "lucide-react";
import Image from "next/image";
import { useRef, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { ActionResult } from "@/lib/action-shared";
import { addContributorAction, previewContributorProfileAction } from "@/actions/contributor-actions";
import {
  CONTRIBUTOR_ROLES,
  isAllowedAvatarUrl,
  normalizeTelegramHandle,
} from "@/lib/contributors";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";

const initial: ActionResult = { ok: false };

export function ContributorManager() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [telegram, setTelegram] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<string>("Tester");
  const [bio, setBio] = useState("");
  const [avatarUrl, setAvatarUrl] = useState("");
  const [fetchedHandle, setFetchedHandle] = useState<string | null>(null);
  const inflightHandle = useRef<string | null>(null);
  const [previewPending, startPreview] = useTransition();
  const [addPending, startAdd] = useTransition();

  function resetForm() {
    setTelegram("");
    setName("");
    setRole("Tester");
    setBio("");
    setAvatarUrl("");
    setFetchedHandle(null);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startAdd(async () => {
      const result = await addContributorAction(initial, formData);
      if (result.ok) {
        toast.success(result.message);
        setOpen(false);
        resetForm();
        router.refresh();
      } else {
        toast.error(result.message ?? "Could not add contributor.");
      }
    });
  }

  function fetchProfile(
    value: string,
    { silent = false, force = false }: { silent?: boolean; force?: boolean } = {},
  ) {
    const handle = normalizeTelegramHandle(value);
    if (!handle) {
      if (!silent) toast.error("Enter a valid Telegram username or t.me link.");
      return;
    }
    const key = handle.toLowerCase();
    if (inflightHandle.current === key) return;
    if (!force && fetchedHandle === key) return;

    inflightHandle.current = key;
    startPreview(async () => {
      try {
        const result = await previewContributorProfileAction(handle);
        if (result.ok && result.profile) {
          setFetchedHandle(result.profile.handle.toLowerCase());
          setTelegram(result.profile.handle);
          setName(result.profile.name);
          setBio(result.profile.bio);
          setAvatarUrl(result.profile.avatarUrl ?? "");
          toast.success(`Fetched @${result.profile.handle} from Telegram.`);
        } else {
          toast.error(result.message ?? "Could not fetch that Telegram profile.");
        }
      } finally {
        inflightHandle.current = null;
      }
    });
  }

  const avatarPreview = isAllowedAvatarUrl(avatarUrl) ? avatarUrl : null;

  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <UserPlus className="size-4" />
        Add contributor
      </Button>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Add contributor"
        description="Paste a Telegram username or t.me link. Public name, bio, and photo are fetched automatically and can be edited before saving."
        wide
      >
        <form onSubmit={submit} className="space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <div className="min-w-0 flex-1">
              <Field label="Telegram username or link" hint="Examples: @username or https://t.me/username">
                <Input
                  name="telegram"
                  value={telegram}
                  onChange={(event) => setTelegram(event.target.value)}
                  onBlur={(event) => fetchProfile(event.target.value, { silent: true })}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter") return;
                    event.preventDefault();
                    fetchProfile(event.currentTarget.value, { force: true });
                  }}
                  placeholder="@username or https://t.me/username"
                  autoComplete="off"
                  required
                />
              </Field>
            </div>
            <Button
              variant="secondary"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => fetchProfile(telegram, { force: true })}
              disabled={previewPending}
              className="w-full sm:w-auto"
            >
              {previewPending ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
              {previewPending ? "Fetching…" : "Fetch profile"}
            </Button>
          </div>

          <div className="flex items-center gap-3 rounded-xl border border-line-soft bg-ink-2/50 p-3">
            <div className="grid size-12 shrink-0 place-items-center overflow-hidden rounded-xl border border-accent/25 bg-accent/10 text-accent">
              {avatarPreview ? (
                <Image
                  src={avatarPreview}
                  alt={name || "Contributor avatar"}
                  width={48}
                  height={48}
                  unoptimized
                  className="size-full object-cover"
                />
              ) : (
                <ImageIcon className="size-5" />
              )}
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-fg">{name || "Profile preview"}</p>
              <p className="truncate text-xs text-muted">
                {bio || (fetchedHandle ? "No public bio found." : "Fetch a Telegram profile or type the details below.")}
              </p>
            </div>
          </div>

          <input type="hidden" name="avatarUrl" value={avatarUrl} />

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Display name">
              <Input
                name="name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={120}
                placeholder="Contributor name"
                required
              />
            </Field>
            <Field label="Title">
              <Select name="role" value={role} onChange={(event) => setRole(event.target.value)}>
                {CONTRIBUTOR_ROLES.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          <Field label="Bio" hint="Shown under the contributor's name on the page.">
            <Textarea
              name="bio"
              value={bio}
              onChange={(event) => setBio(event.target.value)}
              maxLength={500}
              placeholder="Short description of their contribution"
              className="min-h-20"
            />
          </Field>

          <div className="flex justify-end gap-2 border-t border-line-soft pt-4">
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={addPending}>
              {addPending ? <Loader2 className="size-4 animate-spin" /> : <UserPlus className="size-4" />}
              {addPending ? "Adding…" : "Add contributor"}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
