import fs from 'fs';
import { Op } from 'sequelize';
import { createFirecrawlService } from '../services/firecrawlService.js';
import { createAIService } from '../services/aiService.js';
import { resolveModelsByProvider } from './aiModelController.js';
import { validateAndFixPropertyAnalysis, validateAndFixLocationAnalysis } from '../utils/validateAIResponse.js';
import imagekit from '../config/imagekit.js';
import db from '../models/index.js';
import { coalesce, getInFlightCount } from '../utils/requestCoalescer.js';
import logger from '../utils/logger.js';

const { Property, PropertyImage, PropertyAmenity, SearchCache, TrendsCache } = db;

const progressSubs = new Map();

function registerSSEClient(key, sendFn) {
    if (!progressSubs.has(key)) progressSubs.set(key, new Set());
    progressSubs.get(key).add(sendFn);
    return () => {
        const subs = progressSubs.get(key);
        subs?.delete(sendFn);
        if (subs?.size === 0) progressSubs.delete(key);
    };
}

function broadcastProgress(key, event, data) {
    progressSubs.get(key)?.forEach(fn => {
        try { fn(event, data); } catch (_) {}
    });
}

function _modelForKey(key) {
    return key.startsWith('trends:') ? TrendsCache : SearchCache;
}

async function getCached(key) {
    try {
        const Model = _modelForKey(key);
        const cached = await Model.findOne({ where: { cacheKey: key } });
        return cached?.data || null;
    } catch (err) {
        logger.warn('Cache MariaDB read error', { key: key.substring(0, 30), error: err.message });
        return null;
    }
}

async function setCache(key, data) {
    try {
        const Model = _modelForKey(key);
        await Model.upsert({ cacheKey: key, data, createdAt: new Date() });
    } catch (err) {
        logger.warn('Cache MariaDB write error', { key: key.substring(0, 30), error: err.message });
    }
}

export async function getCacheStats() {
    try {
        const count = await SearchCache.count();
        const oldestEntry = await SearchCache.findOne({ order: [['createdAt', 'ASC']] });
        return {
            cachedSearches: count,
            oldestEntry: oldestEntry?.createdAt || null,
            ttlMinutes: 10,
            inFlightRequests: getInFlightCount()
        };
    } catch (err) {
        logger.warn('Cache stats error', { error: err.message });
        return { error: err.message };
    }
}

export async function getLocalitySuggestions(req, res) {
    const city = (req.query.city || '').trim();
    const q = (req.query.q || '').trim().toLowerCase();

    if (!city) {
        return res.status(400).json({ success: false, message: 'city is required' });
    }

    try {
        const docs = await SearchCache.findAll({
            where: {
                cacheKey: { [Op.like]: `search:${city}:%` },
            },
            limit: 50,
            raw: true,
        });

        const seen = new Set();
        const localities = [];
        const cityLower = city.toLowerCase();

        for (const doc of docs) {
            const props = doc.data?.properties || [];
            for (const p of props) {
                const addr = (p.location_address || '').trim();
                if (!addr) continue;

                const parts = addr.split(',').map(s => s.trim()).filter(Boolean);
                for (const part of parts) {
                    const lower = part.toLowerCase();
                    if (lower === cityLower) continue;
                    if (seen.has(lower)) continue;
                    if (q && !lower.includes(q)) continue;
                    seen.add(lower);
                    localities.push(part);
                    if (localities.length >= 40) break;
                }
                if (localities.length >= 40) break;
            }
            if (localities.length >= 40) break;
        }

        res.json({ success: true, localities: localities.slice(0, 8) });
    } catch (err) {
        logger.warn('Locality suggestions error', { city, error: err.message });
        res.status(500).json({ success: false, message: 'Failed to fetch locality suggestions' });
    }
}

async function resolveServices(req) {
    const firecrawlKey = req.headers['x-firecrawl-key']?.trim() || null;
    const serverGithubKey = process.env.GITHUB_MODELS_API_KEY?.trim() || null;
    const serverNvidiaKey = process.env.NVIDIA_API_KEY?.trim() || null;

    if (!firecrawlKey) {
        const err = new Error('Firecrawl API key is required for property search.');
        err.statusCode = 403;
        err.code = 'KEYS_REQUIRED';
        throw err;
    }

    if (!serverGithubKey && !serverNvidiaKey) {
        const err = new Error('AI service temporarily unavailable — please try again later.');
        err.statusCode = 503;
        err.code = 'SERVER_AI_UNAVAILABLE';
        throw err;
    }

    let githubModelsConfig = null;
    let nvidiaModelsConfig = null;
    try {
        const { github, nvidia } = await resolveModelsByProvider();
        const requestedSlug = req.body?.model || req.query?.model || null;

        const prioritise = (list) => {
            if (!requestedSlug) return list;
            const ordered = [...list];
            const idx = ordered.findIndex(m => m.slug === requestedSlug);
            if (idx > 0) {
                const [selected] = ordered.splice(idx, 1);
                ordered.unshift(selected);
            }
            return ordered;
        };

        if (github.length) githubModelsConfig = prioritise(github).map(({ modelId, slug, config }) => ({ modelId, slug, config }));
        if (nvidia.length) nvidiaModelsConfig = prioritise(nvidia).map(({ modelId, slug, config }) => ({ modelId, slug, config }));
    } catch (err) {
        logger.warn('Failed to load AI models from DB, falling back to defaults', { error: err.message });
    }

    return {
        aiService: createAIService(serverGithubKey, serverNvidiaKey, githubModelsConfig, nvidiaModelsConfig),
        firecrawlService: createFirecrawlService(firecrawlKey),
    };
}

function isUnauthorizedError(err) {
    const msg = String(err?.message || '').toLowerCase();
    const code = err?.statusCode || err?.status || 0;
    return code === 401
        || msg.includes('401')
        || msg.includes('unauthorized')
        || msg.includes('invalid token')
        || msg.includes('bad credentials')
        || msg.includes('invalid api key')
        || msg.includes('invalid key');
}

function isCreditsExhaustedError(err) {
    const msg = String(err?.message || '').toLowerCase();
    const code = err?.statusCode || err?.status || 0;
    return code === 402 || msg.includes('402') || msg.includes('insufficient credits') || msg.includes('credits exhausted');
}

export const searchProperties = async (req, res) => {
    const isSSE = req.headers['accept'] === 'text/event-stream';
    let sseWrite = null;
    let sseUnregister = null;

    function writeSSE(event, data) {
        try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch (_) {}
    }

    function sendResult(data) {
        if (sseWrite) {
            sseWrite('result', data);
            sseWrite('done', {});
            res.end();
        } else {
            res.json(data);
        }
    }

    function sendError(status, body) {
        if (sseWrite) {
            sseWrite('error', body);
            res.end();
        } else {
            res.status(status).json(body);
        }
    }

    try {
        const {
            city,
            locality = '',
            bhk = 'Any',
            minPrice = '0',
            maxPrice,
            propertyCategory,
            propertyType,
            possession = 'any',
            limit = 6,
        } = req.body;

        if (!city || !maxPrice) {
            return res.status(400).json({ success: false, message: 'City and maxPrice are required' });
        }

        let services;
        try {
            services = await resolveServices(req);
        } catch (keyErr) {
            return res.status(keyErr.statusCode || 403).json({
                success: false,
                message: keyErr.message,
                error: keyErr.code || 'KEYS_REQUIRED',
            });
        }

        const { firecrawlService, aiService } = services;

        const modelSlug = req.body.model || 'default';
        const cacheKey = `search:${city}:${locality}:${bhk}:${minPrice}:${maxPrice}:${propertyCategory}:${propertyType}:${possession}:limit${limit}:m${modelSlug}`;

        if (isSSE) {
            res.setHeader('Content-Type', 'text/event-stream');
            res.setHeader('Cache-Control', 'no-cache');
            res.setHeader('Connection', 'keep-alive');
            res.setHeader('X-Accel-Buffering', 'no');
            res.flushHeaders();
            sseWrite = writeSSE;

            req.on('close', () => {
                sseUnregister?.();
                if (!res.writableEnded) res.end();
            });
        }

        const cached = await getCached(cacheKey);
        if (cached) {
            logger.info('Cache HIT', { key: cacheKey.substring(0, 50) });
            return sendResult({ success: true, ...cached, fromCache: true });
        }

        logger.info('Property search', { city, locality, bhk, maxPrice, propertyType, possession });

        if (sseWrite) {
            sseWrite('status', {
                stage: 'searching',
                message: `Querying 99acres, MagicBricks, Housing.com for ${bhk !== 'Any' ? bhk + ' ' : ''}${(propertyType || 'properties').toLowerCase()}s in ${locality || city}…`,
            });
            sseUnregister = registerSSEClient(cacheKey, sseWrite);
        }

        let result;
        try {
            result = await coalesce(cacheKey, async () => {
                const rechecked = await getCached(cacheKey);
                if (rechecked) {
                    logger.debug('Coalesce cache filled by another request', { key: cacheKey.substring(0, 50) });
                    return { ...rechecked, fromCoalesce: true };
                }

                const propertiesData = await firecrawlService.findProperties({
                    city,
                    locality,
                    bhk,
                    minPrice,
                    maxPrice,
                    propertyType: propertyType || 'Flat',
                    propertyCategory: propertyCategory || 'Residential',
                    possession,
                    limit: Math.min(limit, 20),
                });

                if (!propertiesData?.properties || propertiesData.properties.length === 0) {
                    return {
                        notFound: true,
                        message: `No ${propertyType || ''} properties found in ${locality ? locality + ', ' : ''}${city} within ₹${parseFloat(maxPrice) < 1 ? Math.round(parseFloat(maxPrice) * 100) + ' Lakhs' : maxPrice + ' Crores'}. Try adjusting your budget or area.`
                    };
                }

                broadcastProgress(cacheKey, 'properties', {
                    properties: propertiesData.properties,
                });

                broadcastProgress(cacheKey, 'status', {
                    stage: 'analyzing',
                    count: propertiesData.properties.length,
                    message: `Found ${propertiesData.properties.length} properties — ranking with AI…`,
                });

                const trendsCacheData = await getCached(`trends:${city}`);
                const cityBenchmarks = trendsCacheData?.analysis?.trends || null;
                if (cityBenchmarks) {
                    logger.debug('City benchmarks loaded from trends cache', { city, count: cityBenchmarks.length });
                }

                let analysis;
                try {
                    const rawAnalysis = await aiService.analyzeProperties(
                        propertiesData.properties,
                        {
                            city,
                            locality,
                            bhk,
                            minPrice,
                            maxPrice,
                            propertyType: propertyType || 'Flat',
                            propertyCategory: propertyCategory || 'Residential',
                            cityBenchmarks,
                        }
                    );
                    analysis = validateAndFixPropertyAnalysis(rawAnalysis, propertiesData.properties);
                } catch (aiError) {
                    logger.error('AI property analysis failed', { error: aiError.message });
                    analysis = {
                        error: 'Analysis temporarily unavailable',
                        overview: propertiesData.properties.slice(0, limit).map(p => ({
                            name: p.building_name || 'Unknown',
                            price: p.total_price || p.price || 'Contact for price',
                            area: p.carpet_area_sqft || p.area_sqft || 'N/A',
                            location: p.location_address || '',
                            highlight: 'Property details available',
                        })),
                        best_value: null,
                        recommendations: ['Contact us for more details'],
                    };
                }

                broadcastProgress(cacheKey, 'analysis', { analysis });

                const payload = { properties: propertiesData.properties, analysis };
                await setCache(cacheKey, payload);
                logger.info('Cache SET', { key: cacheKey.substring(0, 50) });
                return payload;
            });
        } catch (coalesceError) {
            logger.error('Coalesce error', { error: coalesceError.message });

            if (coalesceError.code === 'FIRECRAWL_AUTH_ERROR' || isUnauthorizedError(coalesceError)) {
                return sendError(403, {
                    success: false,
                    message: 'Your Firecrawl API key is invalid or expired. Please update it and try again.',
                    error: 'KEYS_INVALID',
                    provider: 'firecrawl',
                });
            }

            if (coalesceError.code === 'FIRECRAWL_CREDITS_EXHAUSTED') {
                return sendError(402, {
                    success: false,
                    message: 'Your Firecrawl API credits have been exhausted. Please upgrade your plan or add more credits.',
                    error: 'FIRECRAWL_CREDITS_EXHAUSTED',
                    upgradeUrl: 'https://firecrawl.dev/pricing',
                });
            }

            return sendError(503, {
                success: false,
                message: 'Property search service temporarily unavailable. Please try again later.',
                error: 'FIRECRAWL_ERROR',
            });
        } finally {
            sseUnregister?.();
            sseUnregister = null;
        }

        if (result.notFound) {
            return sendError(404, {
                success: false,
                message: result.message,
                properties: [],
                analysis: null,
            });
        }

        if (isSSE && !result.fromCoalesce) {
            sseWrite?.('done', {});
            if (!res.writableEnded) res.end();
        } else {
            sendResult({ success: true, ...result });
        }

    } catch (error) {
        logger.error('Error searching properties', { error: error.message, stack: error.stack });
        sseUnregister?.();
        if (sseWrite) {
            sseWrite('error', { success: false, message: 'Failed to search properties', error: error.message });
            if (!res.writableEnded) res.end();
        } else {
            res.status(500).json({ success: false, message: 'Failed to search properties', error: error.message });
        }
    }
};

export const getLocationTrends = async (req, res) => {
    try {
        const { city } = req.params;
        const { limit = 5 } = req.query;

        if (!city) {
            return res.status(400).json({ success: false, message: 'City parameter is required' });
        }

        let services;
        try {
            services = await resolveServices(req);
        } catch (keyErr) {
            return res.status(keyErr.statusCode || 403).json({
                success: false,
                message: keyErr.message,
                error: keyErr.code || 'KEYS_REQUIRED',
            });
        }

        const { firecrawlService, aiService } = services;
        const cacheKey = `trends:${city}`;

        const cached = await getCached(cacheKey);
        if (cached) {
            logger.info('Cache HIT', { key: cacheKey });
            return res.json({ success: true, ...cached, fromCache: true });
        }

        logger.info('Location trends search', { city });

        let result;
        try {
            result = await coalesce(cacheKey, async () => {
                const rechecked = await getCached(cacheKey);
                if (rechecked) {
                    return { ...rechecked, fromCoalesce: true };
                }

                const locationsData = await firecrawlService.getLocationTrends(city, Math.min(limit, 5));

                if (!locationsData?.locations || locationsData.locations.length === 0) {
                    return {
                        notFound: true,
                        message: `No location trend data available for ${city} at the moment. Please try again later.`
                    };
                }

                let analysis;
                try {
                    const rawAnalysis = await aiService.analyzeLocationTrends(locationsData.locations, city);
                    analysis = validateAndFixLocationAnalysis(rawAnalysis);
                } catch (aiError) {
                    logger.error('AI location analysis failed', { city, error: aiError.message });
                    analysis = {
                        error: 'Analysis temporarily unavailable',
                        trends: [],
                        top_appreciation: null,
                        best_rental_yield: null,
                        investment_tips: ['Contact us for personalized investment advice']
                    };
                }

                const payload = { locations: locationsData.locations, analysis };
                await setCache(cacheKey, payload);
                logger.info('Cache SET', { key: cacheKey });
                return payload;
            });
        } catch (coalesceError) {
            logger.error('Coalesce location trends error', { error: coalesceError.message });

            if (isUnauthorizedError(coalesceError)) {
                return res.status(403).json({
                    success: false,
                    message: 'Your Firecrawl API key is invalid or expired. Please update it and try again.',
                    error: 'KEYS_INVALID',
                    provider: 'firecrawl',
                });
            }

            if (coalesceError.code === 'FIRECRAWL_CREDITS_EXHAUSTED' || isCreditsExhaustedError(coalesceError)) {
                return res.status(402).json({
                    success: false,
                    message: 'Your Firecrawl API credits have been exhausted. Please upgrade your plan or add more credits.',
                    error: 'FIRECRAWL_CREDITS_EXHAUSTED',
                    upgradeUrl: 'https://firecrawl.dev/pricing',
                });
            }

            return res.status(503).json({
                success: false,
                message: 'Location trends service temporarily unavailable. Please try again later.',
                error: 'FIRECRAWL_ERROR'
            });
        }

        if (result.notFound) {
            return res.status(404).json({
                success: false,
                message: result.message,
                locations: [],
                analysis: null
            });
        }

        res.json({ success: true, ...result });

    } catch (error) {
        logger.error("Error getting location trends", { error: error.message, stack: error.stack });
        res.status(500).json({ success: false, message: 'Failed to get location trends', error: error.message });
    }
};

export const validateApiKeys = async (req, res) => {
    const firecrawlKey = req.headers['x-firecrawl-key']?.trim() || null;

    if (!firecrawlKey) {
        return res.status(403).json({
            success: false,
            message: 'Firecrawl API key is required for property search.',
            error: 'KEYS_REQUIRED',
        });
    }

    try {
        const result = await createFirecrawlService(firecrawlKey).validateApiKey();
        return res.json({ success: true, message: 'Firecrawl key verified.', firecrawl: { valid: true, ...result } });
    } catch (err) {
        const isCredits = isCreditsExhaustedError(err);
        if (isCredits) {
            return res.status(402).json({
                success: false,
                message: 'Your Firecrawl API credits have been exhausted.',
                error: 'FIRECRAWL_CREDITS_EXHAUSTED',
                upgradeUrl: 'https://firecrawl.dev/pricing',
            });
        }
        const isNetwork = /network|timeout|econnrefused|fetch/i.test(err.message || '');
        return res.status(isNetwork ? 503 : 403).json({
            success: false,
            message: isNetwork
                ? 'Could not reach Firecrawl right now — please try again.'
                : 'Your Firecrawl API key is invalid or expired.',
            error: isNetwork ? 'KEY_VALIDATION_FAILED' : 'KEYS_INVALID',
        });
    }
};

const EXPIRY_DAYS = 45;

async function uploadImages(files) {
    return Promise.all(
        files.map(async (file) => {
            const result = await imagekit.upload({
                file: fs.readFileSync(file.path),
                fileName: file.originalname,
                folder: 'Property',
            });
            fs.unlink(file.path, (err) => {
                if (err) logger.warn("Error deleting temp file", { error: err?.message });
            });
            return result.url;
        })
    );
}

export const createUserListing = async (req, res) => {
    const transaction = await db.sequelize.transaction();
    try {
        const { title, location, price, beds, baths, sqft, type, availability, description, phone, googleMapLink } = req.body;

        let amenities = [];
        try {
            amenities = req.body.amenities ? JSON.parse(req.body.amenities) : [];
        } catch {
            amenities = Array.isArray(req.body.amenities) ? req.body.amenities : [];
        }

        const missing = ['title', 'location', 'price', 'beds', 'baths', 'sqft', 'type', 'availability', 'description', 'phone']
            .filter((f) => !req.body[f]);
        if (missing.length) {
            await transaction.rollback();
            return res.status(400).json({ success: false, message: `Missing required fields: ${missing.join(', ')}` });
        }

        const files = req.files || [];
        if (files.length === 0) {
            await transaction.rollback();
            return res.status(400).json({ success: false, message: 'At least one image is required' });
        }

        const imageUrls = await uploadImages(files);
        const expiresAt = new Date(Date.now() + EXPIRY_DAYS * 24 * 60 * 60 * 1000);

        const property = await Property.create({
            title,
            location,
            price: Number(price),
            beds: Number(beds),
            baths: Number(baths),
            sqft: Number(sqft),
            type,
            availability,
            description,
            phone,
            googleMapLink: googleMapLink || '',
            status: 'pending',
            postedById: req.user.id,
            expiresAt,
        }, { transaction });

        await PropertyImage.bulkCreate(
            imageUrls.map((url, idx) => ({ propertyId: property.id, url, order: idx })),
            { transaction }
        );

        if (amenities.length) {
            await PropertyAmenity.bulkCreate(
                amenities.map(name => ({ propertyId: property.id, name })),
                { transaction }
            );
        }

        await transaction.commit();

        const created = await Property.findByPk(property.id, {
            include: [
                { model: PropertyImage, as: 'images', order: [['order', 'ASC']] },
                { model: PropertyAmenity, as: 'amenities' },
            ],
        });

        res.status(201).json({ success: true, message: 'Listing submitted for review', property: created.toJSON() });
    } catch (error) {
        await transaction.rollback();
        logger.error("Error creating user listing", { error: error.message, stack: error.stack });
        res.status(500).json({ success: false, message: 'Failed to create listing', error: error.message });
    }
};

export const getUserListings = async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 10;
        const offset = (page - 1) * limit;

        const { count, rows: properties } = await Property.findAndCountAll({
            where: { postedById: req.user.id },
            include: [
                { model: PropertyImage, as: 'images', order: [['order', 'ASC']] },
                { model: PropertyAmenity, as: 'amenities' },
            ],
            order: [['createdAt', 'DESC']],
            limit,
            offset,
        });

        const totalPages = Math.ceil(count / limit);

        res.json({
            success: true,
            properties: properties.map(p => p.toJSON()),
            pagination: {
                currentPage: page,
                totalPages,
                totalProperties: count,
                hasNextPage: page < totalPages,
                hasPreviousPage: page > 1,
                limit
            }
        });
    } catch (error) {
        logger.error("Error fetching user listings", { error: error.message, stack: error.stack });
        res.status(500).json({ success: false, message: 'Failed to fetch listings', error: error.message });
    }
};

export const updateUserListing = async (req, res) => {
    const transaction = await db.sequelize.transaction();
    try {
        const property = await Property.findByPk(req.params.id, {
            include: [
                { model: PropertyImage, as: 'images' },
                { model: PropertyAmenity, as: 'amenities' },
            ],
            transaction,
        });

        if (!property) {
            await transaction.rollback();
            return res.status(404).json({ success: false, message: 'Listing not found' });
        }

        if (!property.postedById || String(property.postedById) !== String(req.user.id)) {
            await transaction.rollback();
            return res.status(403).json({ success: false, message: 'Not authorised to edit this listing' });
        }

        const { title, location, price, beds, baths, sqft, type, availability, description, phone, googleMapLink } = req.body;

        let amenities = property.amenities?.map(a => a.name) || [];
        if (req.body.amenities) {
            try {
                amenities = JSON.parse(req.body.amenities);
            } catch {
                amenities = Array.isArray(req.body.amenities) ? req.body.amenities : amenities;
            }
        }

        let imageUrls = property.images?.map(img => img.url) || [];
        const files = req.files || [];
        if (files.length > 0) {
            imageUrls = await uploadImages(files);
        }

        const updates = {
            ...(title && { title }),
            ...(location && { location }),
            ...(price && { price: Number(price) }),
            ...(beds && { beds: Number(beds) }),
            ...(baths && { baths: Number(baths) }),
            ...(sqft && { sqft: Number(sqft) }),
            ...(type && { type }),
            ...(availability && { availability }),
            ...(description && { description }),
            ...(phone && { phone }),
            googleMapLink: googleMapLink ?? property.googleMapLink,
            status: 'pending',
            rejectionReason: '',
        };

        await property.update(updates, { transaction });

        // Replace images
        await PropertyImage.destroy({ where: { propertyId: property.id }, transaction });
        await PropertyImage.bulkCreate(
            imageUrls.map((url, idx) => ({ propertyId: property.id, url, order: idx })),
            { transaction }
        );

        // Replace amenities
        await PropertyAmenity.destroy({ where: { propertyId: property.id }, transaction });
        if (amenities.length) {
            await PropertyAmenity.bulkCreate(
                amenities.map(name => ({ propertyId: property.id, name })),
                { transaction }
            );
        }

        await transaction.commit();

        const updated = await Property.findByPk(property.id, {
            include: [
                { model: PropertyImage, as: 'images', order: [['order', 'ASC']] },
                { model: PropertyAmenity, as: 'amenities' },
            ],
        });

        res.json({ success: true, message: 'Listing updated and resubmitted for review', property: updated.toJSON() });
    } catch (error) {
        await transaction.rollback();
        logger.error("Error updating user listing", { error: error.message, stack: error.stack });
        res.status(500).json({ success: false, message: 'Failed to update listing', error: error.message });
    }
};

export const deleteUserListing = async (req, res) => {
    const transaction = await db.sequelize.transaction();
    try {
        const property = await Property.findByPk(req.params.id, { transaction });

        if (!property) {
            await transaction.rollback();
            return res.status(404).json({ success: false, message: 'Listing not found' });
        }

        if (!property.postedById || String(property.postedById) !== String(req.user.id)) {
            await transaction.rollback();
            return res.status(403).json({ success: false, message: 'Not authorised to delete this listing' });
        }

        await PropertyImage.destroy({ where: { propertyId: property.id }, transaction });
        await PropertyAmenity.destroy({ where: { propertyId: property.id }, transaction });
        await property.destroy({ transaction });

        await transaction.commit();
        res.json({ success: true, message: 'Listing deleted successfully' });
    } catch (error) {
        await transaction.rollback();
        logger.error("Error deleting user listing", { error: error.message, stack: error.stack });
        res.status(500).json({ success: false, message: 'Failed to delete listing', error: error.message });
    }
};
