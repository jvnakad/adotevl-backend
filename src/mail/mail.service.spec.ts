import { Resend } from 'resend';
import { MailService } from './mail.service';

const mockSend = jest.fn(async () => ({ data: { id: 'mail-1' }, error: null }));
jest.mock('resend', () => ({ Resend: jest.fn(() => ({ emails: { send: mockSend } })) }));

const mockSendMail = jest.fn(async () => ({ messageId: 'smtp-1' }));
const mockCreateTransport = jest.fn(() => ({ sendMail: mockSendMail }));
jest.mock('nodemailer', () => ({ createTransport: (...args: unknown[]) => (mockCreateTransport as any)(...args) }));

describe('MailService', () => {
  const originalEnv = { ...process.env };
  let service: MailService;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.RESEND_API_KEY = 're_test';
    process.env.MAIL_FROM = 'AdoteVL <noreply@adotevl.org>';
    process.env.APP_URL = 'https://app.adotevl.org';
    process.env.LANDING_URL = 'https://adotevl.org';
    delete process.env.MAIL_DRIVER;
    delete process.env.EMAIL_ASSET_URL;
    service = new MailService();
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('cria o cliente com a chave do ambiente', () => {
    expect(Resend).toHaveBeenCalledWith('re_test');
  });

  it('envia confirmação de conta com link para /confirm', async () => {
    await service.sendConfirmationEmail('ana@teste.com', 'Ana', 'code-123');

    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'AdoteVL <noreply@adotevl.org>',
        to: 'ana@teste.com',
        subject: 'Confirme sua conta — AdoteVL',
        html: expect.stringContaining('https://app.adotevl.org/confirm/code-123'),
      }),
    );
  });

  it('envia aprovação com o token no link de acesso', async () => {
    await service.sendApprovalEmail('ana@teste.com', 'Ana', 'jwt-token');

    const [message] = mockSend.mock.calls[0] as any[];
    expect(message.subject).toBe('Sua conta foi aprovada — AdoteVL');
    expect(message.html).toContain('https://app.adotevl.org/signin?token=jwt-token');
    expect(message.html).toContain('Olá, Ana!');
  });

  it('envia a senha temporária no reset', async () => {
    await service.sendPasswordResetEmail('ana@teste.com', 'Ana', 'Ab12Cd34');

    const [message] = mockSend.mock.calls[0] as any[];
    expect(message.subject).toBe('Sua senha foi redefinida — AdoteVL');
    expect(message.html).toContain('Ab12Cd34');
  });

  it('usa remetente e URL padrão quando o ambiente não define', async () => {
    delete process.env.MAIL_FROM;
    delete process.env.APP_URL;

    await service.sendConfirmationEmail('ana@teste.com', 'Ana', 'code-123');

    const [message] = mockSend.mock.calls[0] as any[];
    expect(message.from).toBe('AdoteVL <onboarding@resend.dev>');
    expect(message.html).toContain('http://localhost:5173/confirm/code-123');
  });

  describe('boas-vindas do volante', () => {
    it('apresenta os canais da ONG, sem senha nem link de acesso', async () => {
      await service.sendFloatingWelcomeEmail('bia@teste.com', 'Bia Souza');

      const [message] = mockSend.mock.calls[0] as any[];
      expect(message.to).toBe('bia@teste.com');
      expect(message.subject).toBe('Boas-vindas ao voluntariado da Adote — AdoteVL');
      expect(message.html).toContain('Bia');
      expect(message.html).toContain('https://chat.whatsapp.com/Bs5VdS7vnS0HiuaMrXQvnV');
      expect(message.html).toContain('https://www.instagram.com/adotevl/');
      expect(message.html).toContain('https://wa.me/5541995422456');
      expect(message.html).not.toMatch(/senha/i);
      expect(message.html).not.toContain('https://app.adotevl.org');
    });
  });

  describe('template padrão', () => {
    it('todos os e-mails usam o layout com o logo hospedado na LP', async () => {
      await service.sendConfirmationEmail('ana@teste.com', 'Ana', 'code-123');
      await service.sendApprovalEmail('ana@teste.com', 'Ana', 'jwt');
      await service.sendPasswordResetEmail('ana@teste.com', 'Ana', 'Ab12Cd34');
      await service.sendFloatingWelcomeEmail('ana@teste.com', 'Ana');

      for (const [message] of mockSend.mock.calls as any[]) {
        expect(message.html).toContain('src="https://adotevl.org/email/logo.png"');
        expect(message.html).toContain('Amor não tem raça');
        expect(message.html).toContain('Curitiba/PR');
        expect(message.html).not.toContain('Rua ');
      }
    });

    it('EMAIL_ASSET_URL troca só a origem do logo (links seguem a LANDING_URL)', async () => {
      process.env.EMAIL_ASSET_URL = 'https://lp-adoteapp.netlify.app/';

      await service.sendShiftConfirmationEmail('isa@teste.com', 'Isa', { date: '2026-10-20', startTime: '09:00', endTime: '14:00', cancelToken: 'tok' });

      const [message] = mockSend.mock.calls[0] as any[];
      expect(message.html).toContain('src="https://lp-adoteapp.netlify.app/email/logo.png"');
      expect(message.html).toContain('https://adotevl.org/?gerenciar=tok#agenda');
    });

    it('escapa o nome digitado no cadastro (HTML no e-mail)', async () => {
      await service.sendFloatingWelcomeEmail('x@teste.com', '<img src=x onerror=alert(1)>');

      const [message] = mockSend.mock.calls[0] as any[];
      expect(message.html).not.toContain('<img src=x');
      expect(message.html).toContain('&lt;img');
    });
  });

  describe('agenda de voluntariado', () => {
    const shift = { date: '2026-10-20', startTime: '09:00', endTime: '14:00', cancelToken: 'tok-123' };

    it('confirmação do horário traz data, horário e um único botão "Gerenciar agendamento" na LP', async () => {
      await service.sendShiftConfirmationEmail('isa@teste.com', 'Isa Kaori', shift);

      const [message] = mockSend.mock.calls[0] as any[];
      expect(message.subject).toBe('Voluntariado marcado: 20/10/2026 — AdoteVL');
      expect(message.html).toContain('20/10/2026');
      expect(message.html).toContain('09:00 às 14:00');
      expect(message.html).toContain('https://adotevl.org/?gerenciar=tok-123#agenda');
      expect(message.html).toContain('Gerenciar agendamento');
      expect(message.html).not.toContain('?desmarcar=');
      expect(message.html).toContain('24h');
    });

    it('reagendado pelo voluntário: horário antigo e novo, com o botão de gerenciar', async () => {
      await service.sendShiftRescheduledEmail('isa@teste.com', 'Isa Kaori', shift, { date: '2026-10-22', startTime: '13:00', endTime: '15:00', cancelToken: 'tok-123' });

      const [message] = mockSend.mock.calls[0] as any[];
      expect(message.subject).toBe('Voluntariado reagendado: 22/10/2026 — AdoteVL');
      expect(message.html).toContain('Antes: 20/10/2026, das 09:00 às 14:00');
      expect(message.html).toContain('Agora: 22/10/2026, das 13:00 às 15:00');
      expect(message.html).toContain('https://adotevl.org/?gerenciar=tok-123#agenda');
    });

    it('desmarcado pelo voluntário: confirma o horário desmarcado', async () => {
      await service.sendShiftCancelledEmail('isa@teste.com', 'Isa Kaori', shift);

      const [message] = mockSend.mock.calls[0] as any[];
      expect(message.subject).toBe('Voluntariado desmarcado: 20/10/2026 — AdoteVL');
      expect(message.html).toContain('20/10/2026, das 09:00 às 14:00');
      expect(message.html).not.toContain('gerenciar=');
    });

    it('alterado pela equipe: avisa que foi a ONG, com o antigo, o novo e o botão de gerenciar', async () => {
      await service.sendShiftChangedByTeamEmail('isa@teste.com', 'Isa Kaori', shift, { date: '2026-10-21', startTime: '09:00', endTime: '14:00', cancelToken: 'tok-123' });

      const [message] = mockSend.mock.calls[0] as any[];
      expect(message.subject).toBe('Seu voluntariado mudou: 21/10/2026 — AdoteVL');
      expect(message.html).toContain('A equipe da ONG alterou');
      expect(message.html).toContain('Antes: 20/10/2026');
      expect(message.html).toContain('Agora: 21/10/2026');
      expect(message.html).toContain('?gerenciar=tok-123');
    });

    it('cancelado pela equipe: avisa que foi a ONG', async () => {
      await service.sendShiftCancelledByTeamEmail('isa@teste.com', 'Isa Kaori', shift);

      const [message] = mockSend.mock.calls[0] as any[];
      expect(message.subject).toBe('Seu voluntariado de 20/10/2026 foi cancelado — AdoteVL');
      expect(message.html).toContain('A equipe da ONG cancelou');
    });

    it('confirmação do programa da faculdade traz "Programa: faculdade · curso" (escapado); sem programa a linha some', async () => {
      await service.sendShiftConfirmationEmail('isa@teste.com', 'Isa Kaori', { ...shift, institutionName: 'PUCPR', course: 'Direito <b>' });
      await service.sendShiftConfirmationEmail('isa@teste.com', 'Isa Kaori', { ...shift, institutionName: null, course: null });

      const [withProgram, without] = (mockSend.mock.calls as any[]).map(([message]) => message.html as string);
      expect(withProgram).toContain('Programa: <strong>PUCPR · Direito &lt;b&gt;</strong>');
      expect(without).not.toContain('Programa:');
    });

    it('dia trancado avisa com a mensagem da equipe', async () => {
      await service.sendShiftCancelledByLockEmail('isa@teste.com', 'Isa Kaori', shift, 'Mutirão de castração');

      const [message] = mockSend.mock.calls[0] as any[];
      expect(message.subject).toBe('Seu voluntariado de 20/10/2026 foi cancelado — AdoteVL');
      expect(message.html).toContain('Mutirão de castração');
    });

    it('código para marcar pela LP', async () => {
      await service.sendScheduleCodeEmail('isa@teste.com', 'Isa Kaori', '482913');

      const [message] = mockSend.mock.calls[0] as any[];
      expect(message.subject).toBe('Seu código para a agenda — AdoteVL');
      expect(message.html).toContain('482913');
      expect(message.html).toContain('5 minutos');
      expect(message.html).not.toContain('10 minutos');
    });
  });

  describe('esqueci minha senha', () => {
    it('código: assunto fixo e preheader sem os 6 dígitos, código em destaque no corpo', async () => {
      await service.sendPasswordResetCodeEmail('ana@teste.com', 'Ana Souza', '482913');

      const [message] = mockSend.mock.calls[0] as any[];
      expect(message.to).toBe('ana@teste.com');
      expect(message.subject).toBe('Seu código para redefinir a senha — AdoteVL');
      expect(message.subject).not.toContain('482913');
      expect(message.html).toContain('Use o código para criar uma nova senha.');
      expect(message.html).toContain('482913');
      expect(message.html).toContain('Ele vale por 5 minutos. Se pedir outro, use sempre o último.');
      expect(message.html).toContain('Se não foi você que pediu, ignore este e-mail. Sua senha continua a mesma.');
      // O código aparece uma vez só: nem preheader nem título o repetem
      expect(message.html.split('482913')).toHaveLength(2);
    });

    it('nome do usuário é escapado nos dois e-mails (CA-69)', async () => {
      const name = '<script>alert(1)</script>\r\nBcc: x@x.com';

      await service.sendPasswordResetCodeEmail('ana@teste.com', name, '482913');
      await service.sendPasswordChangedEmail('ana@teste.com', name);

      for (const [message] of mockSend.mock.calls as any[]) {
        expect(message.html).not.toContain('<script>');
        expect(message.subject).not.toMatch(/[\r\n]/);
      }
    });

    it('senha alterada: data e hora de Brasília, botão para o painel e canais da ONG, sem senha nem código', async () => {
      await service.sendPasswordChangedEmail('ana@teste.com', 'Ana Souza', new Date('2026-10-21T15:30:00Z'));

      const [message] = mockSend.mock.calls[0] as any[];
      expect(message.subject).toBe('Sua senha foi alterada — AdoteVL');
      expect(message.html).toContain('21/10/2026');
      expect(message.html).toContain('12:30');
      expect(message.html).toContain('href="https://app.adotevl.org/signin"');
      expect(message.html).toContain('Entrar no painel');
      expect(message.html).toContain('Não foi você? Fale com a gente agora');
      expect(message.html).toContain('https://wa.me/5541995422456');
    });

    it('falha de envio do código não grava os 6 dígitos no log (CA-68)', async () => {
      const log = jest.spyOn((service as any).logger, 'error').mockImplementation(() => undefined);
      mockSend.mockResolvedValueOnce({ data: null, error: { name: 'validation_error', message: 'API key is invalid' } } as any);

      await service.sendPasswordResetCodeEmail('ana@teste.com', 'Ana', '482913');

      expect(log).toHaveBeenCalledTimes(1);
      expect(log.mock.calls[0][0]).not.toContain('482913');
    });
  });

  describe('código da troca de e-mail', () => {
    it('falha de envio não loga o endereço novo, nem na mensagem do provedor', async () => {
      const logger = jest.spyOn((service as any).logger, 'error').mockImplementation(() => undefined);
      mockSend.mockResolvedValueOnce({ data: null, error: { message: 'Invalid recipient novo@exemplo.com' } } as any);

      await service.sendEmailChangeCodeEmail('novo@exemplo.com', '123456');

      const line = String(logger.mock.calls[0][0]);
      expect(line).toContain('*@exemplo.com');
      expect(line).not.toContain('novo@exemplo.com');
      expect(line).not.toContain('123456');
    });
  });

  describe('ambiente de desenvolvimento', () => {
    it('MAIL_DRIVER=smtp envia pelo SMTP local (Mailpit) e não pelo Resend', async () => {
      process.env.MAIL_DRIVER = 'smtp';
      process.env.SMTP_HOST = 'mailpit';
      process.env.SMTP_PORT = '1025';
      const local = new MailService();

      await local.sendScheduleCodeEmail('isa@teste.com', 'Isa', '482913');

      expect(mockCreateTransport).toHaveBeenCalledWith({ host: 'mailpit', port: 1025, secure: false });
      expect(mockSendMail).toHaveBeenCalledWith(expect.objectContaining({ from: 'AdoteVL <noreply@adotevl.org>', to: 'isa@teste.com', subject: 'Seu código para a agenda — AdoteVL' }));
      expect(mockSend).not.toHaveBeenCalled();
    });

    it('falha do Resend vai para o log em vez de sumir', async () => {
      const log = jest.spyOn((service as any).logger, 'error').mockImplementation(() => undefined);
      mockSend.mockResolvedValueOnce({ data: null, error: { name: 'validation_error', message: 'API key is invalid' } } as any);

      await service.sendScheduleCodeEmail('isa@teste.com', 'Isa', '482913');

      expect(log).toHaveBeenCalledWith(expect.stringContaining('API key is invalid'));
    });
  });
});
