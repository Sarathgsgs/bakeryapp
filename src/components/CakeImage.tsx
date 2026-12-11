import React, { useState } from 'react';
import { Cake } from 'lucide-react';

interface CakeImageProps {
  src: string;
  alt: string;
  className?: string;
}

export const CakeImage: React.FC<CakeImageProps> = ({ src, alt, className = '' }) => {
  const [failed, setFailed] = useState(false);

  if (failed || !src) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-[#F3EFEA] dark:bg-neutral-800 text-[#8B837C] dark:text-neutral-400 p-4 text-center ${className}`}
      >
        <Cake className="h-7 w-7 mb-1.5 opacity-60" />
        <span className="text-xs font-medium line-clamp-2">{alt}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`object-cover ${className}`}
    />
  );
};
