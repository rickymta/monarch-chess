import { create } from "@bufbuild/protobuf";
import { Code, ConnectError, createRouterTransport } from "@connectrpc/connect";
import {
  AccountService,
  AuthService,
  MeSchema,
  RealtimeService,
  ProgressSchema,
  UserSummarySchema,
} from "@monarch/api";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { renderApp } from "@/test/render";

const userEvent = {
  type: async (el: HTMLElement, text: string) => {
    fireEvent.change(el, { target: { value: text } });
  },
  click: async (el: HTMLElement) => {
    fireEvent.click(el);
  },
};
const guest = () => {
  throw new ConnectError("", Code.Unauthenticated);
};
const makeMe = (emailVerified: boolean) =>
  create(MeSchema, {
    user: create(UserSummarySchema, { id: "u1", displayName: "An" }),
    points: 5n,
    emailVerified,
    progress: create(ProgressSchema, { level: 1 }),
  });

it("logs in and lands on the next path", async () => {
  const login = vi.fn(() => ({}));
  const transport = createRouterTransport(({ service }) => {
    service(AuthService, { login });
    service(AccountService, { getMe: () => ({ me: makeMe(true) }) });
  });
  const { router } = renderApp("/dang-nhap?next=%2Flich-su", transport);
  await userEvent.type(await screen.findByLabelText("Email"), "a@b.vn");
  await userEvent.type(screen.getByLabelText("Mật khẩu"), "secret123");
  await userEvent.click(screen.getByRole("button", { name: "Đăng nhập" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/lich-su"));
  expect(login).toHaveBeenCalledWith(
    expect.objectContaining({ email: "a@b.vn", password: "secret123" }),
    expect.anything(),
  );
});

it("shows the server message when login fails", async () => {
  const transport = createRouterTransport(({ service }) => {
    service(AuthService, {
      login: () => {
        throw new ConnectError("Sai email hoặc mật khẩu", Code.Unauthenticated);
      },
    });
    service(AccountService, { getMe: guest });
  });
  renderApp("/dang-nhap", transport);
  await userEvent.type(await screen.findByLabelText("Email"), "a@b.vn");
  await userEvent.type(screen.getByLabelText("Mật khẩu"), "x");
  await userEvent.click(screen.getByRole("button", { name: "Đăng nhập" }));
  expect(await screen.findByText("Sai email hoặc mật khẩu")).toBeInTheDocument();
});

it("verifies the email once for the token in the URL", async () => {
  const verifyEmail = vi.fn(() => ({}));
  const transport = createRouterTransport(({ service }) => {
    service(AuthService, { verifyEmail });
    service(AccountService, { getMe: guest });
  });
  renderApp("/xac-minh-email?token=abc", transport, { strict: true });
  expect(await screen.findByText("Đã xác minh email")).toBeInTheDocument();
  expect(verifyEmail).toHaveBeenCalledTimes(1);
  expect(verifyEmail).toHaveBeenCalledWith(
    expect.objectContaining({ token: "abc" }),
    expect.anything(),
  );
});

it("shows the unverified banner and resends the email", async () => {
  const resend = vi.fn(() => ({}));
  const transport = createRouterTransport(({ service }) => {
    service(AuthService, { resendVerificationEmail: resend });
    service(AccountService, { getMe: () => ({ me: makeMe(false) }) });
  });
  renderApp("/ho-so", transport);
  expect(await screen.findByText(/Email chưa xác minh/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Gửi lại" }));
  await waitFor(() => expect(resend).toHaveBeenCalledTimes(1));
});

it("on the lobby the unverified notice is a dock button with a popover that resends", async () => {
  const resend = vi.fn(() => ({}));
  const transport = createRouterTransport(({ service }) => {
    service(AuthService, { resendVerificationEmail: resend });
    service(AccountService, { getMe: () => ({ me: makeMe(false) }) });
  });
  renderApp("/", transport);
  const warn = await screen.findByRole("button", { name: "Email chưa xác minh" });
  expect(screen.queryByText(/kiểm tra hộp thư/)).not.toBeInTheDocument();
  await userEvent.click(warn);
  expect(screen.getByText(/kiểm tra hộp thư/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Gửi lại" }));
  await waitFor(() => expect(resend).toHaveBeenCalledTimes(1));
});

it("hides the banner for a verified player", async () => {
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, { getMe: () => ({ me: makeMe(true) }) });
  });
  renderApp("/", transport);
  await screen.findByText("5");
  expect(screen.queryByText(/Email chưa xác minh/)).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Email chưa xác minh" })).not.toBeInTheDocument();
});

it("always shows the neutral message after a password reset request", async () => {
  const transport = createRouterTransport(({ service }) => {
    service(AuthService, { requestPasswordReset: () => ({}) });
    service(AccountService, { getMe: guest });
  });
  renderApp("/quen-mat-khau", transport);
  await userEvent.type(await screen.findByLabelText("Email"), "a@b.vn");
  await userEvent.click(screen.getByRole("button", { name: "Gửi hướng dẫn" }));
  expect(
    await screen.findByText("Nếu email tồn tại, bạn sẽ nhận được thư hướng dẫn"),
  ).toBeInTheDocument();
});

it("shows the error instead of the neutral message when the reset request cannot be sent", async () => {
  const requestPasswordReset = vi.fn(() => {
    throw new ConnectError("", Code.ResourceExhausted);
  });
  const transport = createRouterTransport(({ service }) => {
    service(AuthService, { requestPasswordReset });
    service(AccountService, { getMe: guest });
  });
  renderApp("/quen-mat-khau", transport);
  await userEvent.type(await screen.findByLabelText("Email"), "a@b.vn");
  await userEvent.click(screen.getByRole("button", { name: "Gửi hướng dẫn" }));
  expect(await screen.findByText("Thao tác quá nhanh, thử lại sau")).toBeInTheDocument();
  expect(screen.queryByText("Nếu email tồn tại, bạn sẽ nhận được thư hướng dẫn")).toBeNull();
  expect(screen.getByRole("button", { name: "Gửi hướng dẫn" })).toBeInTheDocument();
});

it("keeps the neutral message when the email is unknown", async () => {
  const transport = createRouterTransport(({ service }) => {
    service(AuthService, {
      requestPasswordReset: () => {
        throw new ConnectError("Không tìm thấy email", Code.NotFound);
      },
    });
    service(AccountService, { getMe: guest });
  });
  renderApp("/quen-mat-khau", transport);
  await userEvent.type(await screen.findByLabelText("Email"), "a@b.vn");
  await userEvent.click(screen.getByRole("button", { name: "Gửi hướng dẫn" }));
  expect(
    await screen.findByText("Nếu email tồn tại, bạn sẽ nhận được thư hướng dẫn"),
  ).toBeInTheDocument();
  expect(screen.queryByText("Không tìm thấy email")).toBeNull();
});

it("resets the password with the token", async () => {
  const resetPassword = vi.fn(() => ({}));
  const transport = createRouterTransport(({ service }) => {
    service(AuthService, { resetPassword });
    service(AccountService, { getMe: guest });
  });
  renderApp("/dat-lai-mat-khau?token=tok", transport);
  await userEvent.type(await screen.findByLabelText("Mật khẩu mới"), "newpass123");
  await userEvent.type(screen.getByLabelText("Nhập lại mật khẩu"), "newpass123");
  await userEvent.click(screen.getByRole("button", { name: "Đặt lại mật khẩu" }));
  expect(await screen.findByRole("link", { name: "Đăng nhập" })).toBeInTheDocument();
  expect(resetPassword).toHaveBeenCalledWith(
    expect.objectContaining({ token: "tok", newPassword: "newpass123" }),
    expect.anything(),
  );
});

it("registers and goes to the lobby", async () => {
  const register = vi.fn(() => ({}));
  const transport = createRouterTransport(({ service }) => {
    service(AuthService, { register });
    service(AccountService, { getMe: () => ({ me: makeMe(false) }) });
  });
  const { router } = renderApp("/dang-ky", transport);
  await userEvent.type(await screen.findByLabelText("Tên hiển thị"), "An");
  await userEvent.type(screen.getByLabelText("Email"), "a@b.vn");
  await userEvent.type(screen.getByLabelText("Mật khẩu"), "secret123");
  await userEvent.click(screen.getByRole("button", { name: "Đăng ký" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/"));
  expect(register).toHaveBeenCalledWith(
    expect.objectContaining({ displayName: "An", email: "a@b.vn", password: "secret123" }),
    expect.anything(),
  );
});

it("logs out and goes to the login page", async () => {
  const logout = vi.fn(() => ({}));
  const transport = createRouterTransport(({ service }) => {
    service(AuthService, { logout });
    service(AccountService, { getMe: () => ({ me: makeMe(true) }) });
  });
  const { router } = renderApp("/", transport);
  await userEvent.click(await screen.findByRole("button", { name: "Tài khoản" }));
  await userEvent.click(screen.getByRole("button", { name: "Đăng xuất" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/dang-nhap"));
  expect(logout).toHaveBeenCalledTimes(1);
});

it("treats an already-expired session as a successful logout", async () => {
  const transport = createRouterTransport(({ service }) => {
    service(AuthService, {
      logout: () => {
        throw new ConnectError("", Code.Unauthenticated);
      },
    });
    service(AccountService, { getMe: () => ({ me: makeMe(true) }) });
  });
  const { router } = renderApp("/", transport);
  await userEvent.click(await screen.findByRole("button", { name: "Tài khoản" }));
  await userEvent.click(screen.getByRole("button", { name: "Đăng xuất" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/dang-nhap"));
});

it("survives StrictMode when the guard's getMe is still in flight", async () => {
  vi.stubGlobal(
    "WebSocket",
    class {
      send() {}
      close() {}
    },
  );
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: async () => {
        await new Promise((r) => setTimeout(r, 30));
        return { me: makeMe(true) };
      },
    });
    service(RealtimeService, { issueTicket: () => ({ ticket: "t" }) });
  });
  renderApp("/lich-su", transport, { strict: true });
  expect(await screen.findByRole("heading", { name: "Lịch sử" })).toBeInTheDocument();
  expect(screen.queryByText("Có lỗi xảy ra, thử lại sau")).not.toBeInTheDocument();
  vi.unstubAllGlobals();
});
