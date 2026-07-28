import db from '../models/index.js';
import logger from '../utils/logger.js';

const { AIModel } = db;

let _cache = null;
let _cacheExpiry = 0;

function invalidateCache() {
  _cache = null;
  _cacheExpiry = 0;
}

const SEED_MODELS = [
  {
    name: 'GPT-4.1',
    slug: 'gpt-4-1',
    modelId: 'openai/gpt-4.1',
    provider: 'github',
    badge: 'Fast · Reliable',
    description: 'OpenAI GPT-4.1 via GitHub Models. Best JSON accuracy, lowest latency.',
    isActive: true,
    isDefault: true,
    order: 0,
    config: {
      maxTokens: 32768,
      timeoutMs: 30000,
      temperature: 0.3,
      topP: 1.0,
      enableThinking: false,
      reasoningBudget: null,
    },
  },
  {
    name: 'Llama 4 Scout',
    slug: 'llama-4-scout',
    modelId: 'meta/Llama-4-Scout-17B-16E-Instruct',
    provider: 'github',
    badge: 'Open Source · Fast',
    description: '17B MoE model from Meta. Sub-second responses, no rate limits on free tier.',
    isActive: true,
    isDefault: false,
    order: 1,
    config: {
      maxTokens: 4096,
      timeoutMs: 45000,
      temperature: 0.3,
      topP: 0.1,
      enableThinking: false,
      reasoningBudget: null,
    },
  },
  {
    name: 'Mistral Medium 3',
    slug: 'mistral-medium-3',
    modelId: 'mistral-ai/mistral-medium-2505',
    provider: 'github',
    badge: 'Open Source · Reliable',
    description: 'Mistral Medium 3 (May 2025). Reliable fallback with consistent formatting.',
    isActive: true,
    isDefault: false,
    order: 2,
    config: {
      maxTokens: 4096,
      timeoutMs: 45000,
      temperature: 0.3,
      topP: 0.01,
      enableThinking: false,
      reasoningBudget: null,
    },
  },
  {
    name: 'Nemotron Nano',
    slug: 'nemotron-nano',
    modelId: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
    provider: 'nvidia',
    badge: 'Fast · Reasoning',
    description: '30B reasoning model. Balanced speed and quality for most searches.',
    isActive: true,
    isDefault: false,
    order: 3,
    config: {
      maxTokens: 65536,
      timeoutMs: 120000,
      temperature: 0.6,
      topP: 0.95,
      enableThinking: true,
      reasoningBudget: 16384,
    },
  },
  {
    name: 'Mistral Medium',
    slug: 'mistral-medium',
    modelId: 'mistralai/mistral-medium-3.5-128b',
    provider: 'nvidia',
    badge: 'Fast · Reliable',
    description: '128B model, no reasoning. Quickest responses, consistently formatted output.',
    isActive: true,
    isDefault: false,
    order: 5,
    config: {
      maxTokens: 6000,
      timeoutMs: 90000,
      temperature: 0.3,
      topP: 1,
      enableThinking: false,
      reasoningBudget: null,
    },
  },
];

async function seedDefaultModels() {
  try {
    await AIModel.bulkCreate(SEED_MODELS, { ignoreDuplicates: true });
    logger.info('AIModel: seeded 6 default models (3 GitHub + 3 NVIDIA)');
  } catch (err) {
    logger.warn('AIModel seed skipped (already exists or error)', { error: err.message });
  }
}

export async function resolveActiveModels() {
  if (_cache && Date.now() < _cacheExpiry) return _cache;

  let models = await AIModel.findAll({
    where: { isActive: true },
    order: [['order', 'ASC']],
    raw: true,
  });

  if (!models.length) {
    await seedDefaultModels();
    models = await AIModel.findAll({
      where: { isActive: true },
      order: [['order', 'ASC']],
      raw: true,
    });
  }

  _cache = models;
  _cacheExpiry = Date.now() + 5 * 60 * 1000;
  return models;
}

export async function resolveModelsByProvider() {
  const all = await resolveActiveModels();
  return {
    github: all.filter(m => (m.provider || 'nvidia') === 'github'),
    nvidia: all.filter(m => (m.provider || 'nvidia') === 'nvidia'),
  };
}

export async function getPublicModels(req, res) {
  try {
    const models = await resolveActiveModels();
    const safe = models.map(({ name, slug, badge, description, isDefault }) => ({
      name, slug, badge, description, isDefault,
    }));
    res.json({ success: true, models: safe });
  } catch (err) {
    logger.error('getPublicModels error', { error: err.message });
    res.status(500).json({ success: false, message: 'Failed to fetch AI models' });
  }
}

export async function listModels(req, res) {
  try {
    const models = await AIModel.findAll({ order: [['order', 'ASC']] });
    res.json({ success: true, models: models.map(m => m.toJSON()) });
  } catch (err) {
    logger.error('listModels error', { error: err.message });
    res.status(500).json({ success: false, message: 'Failed to fetch models' });
  }
}

export async function createModel(req, res) {
  try {
    const { name, slug, modelId, badge, description, isActive, isDefault, order, config } = req.body;
    if (!name || !slug || !modelId) {
      return res.status(400).json({ success: false, message: 'name, slug, and modelId are required' });
    }

    if (isDefault) {
      await AIModel.update({ isDefault: false }, { where: { isDefault: true } });
    }

    const model = await AIModel.create({ name, slug, modelId, badge, description, isActive, isDefault, order: order ?? 0, config });
    invalidateCache();
    res.status(201).json({ success: true, model: model.toJSON() });
  } catch (err) {
    if (err.name === 'SequelizeUniqueConstraintError') {
      return res.status(400).json({ success: false, message: 'A model with that slug already exists' });
    }
    logger.error('createModel error', { error: err.message });
    res.status(500).json({ success: false, message: 'Failed to create model' });
  }
}

export async function updateModel(req, res) {
  try {
    const { id } = req.params;
    const updates = req.body;

    if (updates.isDefault) {
      await AIModel.update({ isDefault: false }, { where: { id: { [db.Sequelize.Op.ne]: id }, isDefault: true } });
    }

    const [updated] = await AIModel.update(updates, { where: { id } });
    if (!updated) return res.status(404).json({ success: false, message: 'Model not found' });

    const model = await AIModel.findByPk(id);
    invalidateCache();
    res.json({ success: true, model: model.toJSON() });
  } catch (err) {
    logger.error('updateModel error', { error: err.message });
    res.status(500).json({ success: false, message: 'Failed to update model' });
  }
}

export async function deleteModel(req, res) {
  try {
    const { id } = req.params;
    const deleted = await AIModel.destroy({ where: { id } });
    if (!deleted) return res.status(404).json({ success: false, message: 'Model not found' });

    invalidateCache();
    res.json({ success: true, message: 'Model deleted' });
  } catch (err) {
    logger.error('deleteModel error', { error: err.message });
    res.status(500).json({ success: false, message: 'Failed to delete model' });
  }
}
