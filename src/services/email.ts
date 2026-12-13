
import nodemailer from 'nodemailer';

// Configure SMTP from environment variables
const createTransporter = () => {
    return nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: parseInt(process.env.SMTP_PORT || '587'),
        secure: process.env.SMTP_PORT === '465', // true for 465, false for other ports
        auth: {
            user: process.env.SMTP_USER,
            pass: process.env.SMTP_PASS,
        },
    });
};

export const sendVerificationEmail = async (email: string, code: string) => {
    // If SMTP is not configured, log to console as fallback
    if (!process.env.SMTP_HOST) {
        console.warn('⚠️ SMTP not configured. Verification code for', email, 'is:', code);
        return;
    }

    const transporter = createTransporter();

    const mailOptions = {
        from: process.env.SMTP_FROM || '"AI-SportBet Analyst" <no-reply@ai-sportbet.local>',
        to: email,
        subject: 'Verify your AI-SportBet Analyst account',
        text: `Your verification code is: ${code}`,
        html: `
            <div style="font-family: Arial, sans-serif; padding: 20px; color: #333;">
                <h2 style="color: #00f2ff;">AI-SportBet Analyst</h2>
                <p>Thank you for joining the intelligence network.</p>
                <p>Your verification code is:</p>
                <div style="font-size: 32px; font-weight: bold; letter-spacing: 5px; margin: 20px 0;">${code}</div>
                <p>This code will expire in 10 minutes.</p>
            </div>
        `,
    };

    try {
        await transporter.sendMail(mailOptions);
        console.log('📧 Verification email sent to:', email);
    } catch (error) {
        console.error('❌ Failed to send email:', error);
        throw new Error('Email delivery failed');
    }
};
