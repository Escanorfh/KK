import type { PublicUser } from "../repositories/user.repository";
import type { SessionRow } from "../repositories/session.repository";
import type { DeviceRow } from "../repositories/device.repository";

declare global {
  namespace Express {
    interface Request {
      auth?: {
        user: PublicUser;
        session: SessionRow;
        device?: DeviceRow;
      };
    }
  }
}

export {};