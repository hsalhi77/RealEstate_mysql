import db from '../models/index.js';
import emailService from '../services/emailService.js';

const { NewsletterSubscription } = db;

const submitNewsletter = async (req, res) => {
  try {
    const { email } = req.body;

    if (!email) {
      return res.status(400).json({
        message: 'Email is required',
        success: false,
      });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return res.status(400).json({
        message: 'Please provide a valid email address',
        success: false,
      });
    }

    const normalizedEmail = email.toLowerCase().trim();

    const existingSubscription = await NewsletterSubscription.findOne({ where: { email: normalizedEmail } });
    if (existingSubscription) {
      return res.status(400).json({
        message: 'Email already subscribed to newsletter',
        success: false,
      });
    }

    const savedNewsletter = await NewsletterSubscription.create({ email: normalizedEmail });

    try {
      await emailService.sendNewsletterWelcome(email);
    } catch (emailError) {
      console.error('Failed to send newsletter welcome email:', emailError);
    }

    res.json({
      message: 'Newsletter subscribed successfully',
      success: true,
      subscription: savedNewsletter.toJSON(),
    });
  } catch (error) {
    console.error('Error saving newsletter data:', error);
    res.status(500).json({
      message: 'Server error',
      success: false,
    });
  }
};

const unsubscribeNewsletter = async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) {
      return res.status(400).json({ message: 'Email is required', success: false });
    }
    await NewsletterSubscription.destroy({ where: { email: email.toLowerCase().trim() } });
    return res.status(200).json({ message: 'You have been unsubscribed.', success: true });
  } catch (error) {
    console.error('Error unsubscribing:', error);
    return res.status(500).json({ message: 'Server error', success: false });
  }
};

export { submitNewsletter, unsubscribeNewsletter };
