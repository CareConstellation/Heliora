'use client';

import { type Doctor } from '@/types';
import Image from 'next/image';
import { BadgeCheck, BookUser } from 'lucide-react';
import { useContactResolver } from '@/hooks/useAddressBook';

interface Props {
  doctor: Doctor;
  onSelect?: (doctor: Doctor) => void;
}

export default function DoctorCard({ doctor, onSelect }: Props) {
  const { resolve } = useContactResolver();
  const contact = resolve(doctor.address);

  const content = (
    <>
      <p className="font-semibold text-text-1">{doctor.name}</p>
      <div className="mt-2 flex items-center gap-2">
        <Image
          src={doctor.avatarUrl ?? `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#1a201e"/><text x="20" y="25" text-anchor="middle" fill="#a5b5b0" font-size="14">${doctor.name.slice(0, 1).toUpperCase()}</text></svg>`)}`}
          alt={`${doctor.name} avatar`}
          width={40}
          height={40}
          className="h-10 w-10 rounded-full object-cover"
          unoptimized={!doctor.avatarUrl}
          placeholder={doctor.avatarUrl ? 'blur' : 'empty'}
          blurDataURL="data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP"
        />
        <div>
      <p className="text-xs text-text-2">{doctor.specialty}</p>
        </div>
      </div>
      {contact && (
        <p className="mt-1.5 inline-flex items-center gap-1 text-2xs text-text-2">
          <BookUser className="w-3 h-3" style={{ color: '#00C896' }} />
          In your contacts as {contact.alias}
          {contact.verified && (
            <BadgeCheck
              className="w-3 h-3"
              style={{ color: '#00C896' }}
              aria-label="Verified provider"
            />
          )}
        </p>
      )}
    </>
  );

  if (onSelect) {
    return (
      <button
        onClick={() => onSelect(doctor)}
        className="text-left w-full rounded-xl border border-border bg-surface-card p-4 hover:border-green hover:shadow-card transition-all"
      >
        {content}
      </button>
    );
  }

  return (
    <div className="rounded-xl border border-border bg-surface-card p-4 transition-all">
      {content}
    </div>
  );
}
