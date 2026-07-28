import cron from 'node-cron';
import { Op } from 'sequelize';
import db from '../models/index.js';

const { User } = db;

/**
 * Auto-unsuspend cron job
 * Runs daily at 00:10 to check for expired suspensions
 * Automatically reactivates users whose suspension period has ended
 */
export function startAutoUnsuspendJob() {
  cron.schedule('10 0 * * *', async () => {
    try {
      console.log('[AutoUnsuspend] Starting daily auto-unsuspend check...');

      const [count] = await User.update(
        {
          status: 'active',
          suspendedUntil: null,
          suspendReason: null,
          suspendedAt: null,
          suspendedBy: null,
        },
        {
          where: {
            status: 'suspended',
            suspendedUntil: {
              [Op.lt]: new Date(),
              [Op.ne]: null,
            },
          },
        }
      );

      if (count > 0) {
        console.log(`✅ [AutoUnsuspend] ${count} user(s) automatically unsuspended.`);
      } else {
        console.log('ℹ️  [AutoUnsuspend] No users to unsuspend today.');
      }
    } catch (error) {
      console.error('❌ [AutoUnsuspend] Error during auto-unsuspend:', error);
    }
  });
}

/**
 * Manual function to check for expired suspensions
 * Can be called directly for testing or manual runs
 */
export async function checkExpiredSuspensions() {
  try {
    const [count] = await User.update(
      {
        status: 'active',
        suspendedUntil: null,
        suspendReason: null,
        suspendedAt: null,
        suspendedBy: null,
      },
      {
        where: {
          status: 'suspended',
          suspendedUntil: {
            [Op.lt]: new Date(),
            [Op.ne]: null,
          },
        },
      }
    );

    console.log(`Manual unsuspend check: ${count} user(s) reactivated`);
    return count;
  } catch (error) {
    console.error('Error in manual unsuspend check:', error);
    throw error;
  }
}
