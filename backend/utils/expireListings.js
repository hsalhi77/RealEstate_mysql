import cron from 'node-cron';
import { Op } from 'sequelize';
import db from '../models/index.js';

const { Property } = db;

/**
 * Auto-expire active listings whose expiresAt date has passed.
 * Runs once every day at 00:05 (server local time).
 *
 * Only user-submitted listings have a non-null expiresAt.
 * Admin-added properties have expiresAt: null and are never expired by this job.
 */
export function startExpireListingsJob() {
    cron.schedule('5 0 * * *', async () => {
        try {
            const [count] = await Property.update(
                { status: 'expired' },
                {
                    where: {
                        status: 'active',
                        expiresAt: {
                            [Op.lt]: new Date(),
                            [Op.ne]: null,
                        },
                    },
                }
            );

            if (count > 0) {
                console.log(`[ExpireListings] ${count} listing(s) marked as expired.`);
            }
        } catch (err) {
            console.error('[ExpireListings] Cron job failed:', err.message);
        }
    });
}
