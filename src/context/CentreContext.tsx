"use client";

import React, { createContext, useContext, useState, useEffect } from "react";
import { useSession } from "next-auth/react";

interface CentreContextType {
  activeCentre: string;
  setActiveCentre: (centreId: string) => void;
}

const CentreContext = createContext<CentreContextType | undefined>(undefined);

export const CentreProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { data: session, status } = useSession();
  const [activeCentre, setActiveCentreState] = useState<string>("All");

  const setActiveCentre = (centreId: string) => {
    setActiveCentreState(centreId);
    if (typeof window !== "undefined") {
      localStorage.setItem("mmos_active_centre", centreId);
    }
  };

  useEffect(() => {
    if (status !== "authenticated" || !session?.user) return;
    const user = session.user as any;
    if (user.role !== "owner" && user.role !== "front_desk" && user.centre_id) {
      setActiveCentreState(user.centre_id);
    } else if (typeof window !== "undefined") {
      const saved = localStorage.getItem("mmos_active_centre");
      if (saved) setActiveCentreState(saved);
    }
  }, [status, session]);

  return (
    <CentreContext.Provider value={{ activeCentre, setActiveCentre }}>
      {children}
    </CentreContext.Provider>
  );
};

export const useCentre = () => {
  const context = useContext(CentreContext);
  if (!context) {
    throw new Error("useCentre must be used within a CentreProvider");
  }
  return context;
};
