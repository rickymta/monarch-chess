import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import {
  AccountService,
  AuthService,
  GetMeResponseSchema,
  LoginResponseSchema,
  MeSchema,
  Role,
  UserSummarySchema,
} from "@monarch/api";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { createRouterTransport } from "@connectrpc/connect";
import { renderAdmin } from "@/test/render";

function loginTransport(accept: boolean) {
  let signedIn = false;
  const logins: { email: string; password: string }[] = [];
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: () => {
        if (!signedIn) throw new ConnectError("Bạn cần đăng nhập", Code.Unauthenticated);
        return create(GetMeResponseSchema, {
          me: create(MeSchema, {
            user: create(UserSummarySchema, {
              id: "u1",
              displayName: "Quản trị",
              role: Role.ADMIN,
            }),
          }),
        });
      },
    });
    service(AuthService, {
      login: (req) => {
        logins.push({ email: req.email, password: req.password });
        if (!accept)
          throw new ConnectError("Email hoặc mật khẩu không đúng.", Code.Unauthenticated);
        signedIn = true;
        return create(LoginResponseSchema, {});
      },
    });
  });
  return { transport, logins };
}

async function fillAndSubmit() {
  fireEvent.change(await screen.findByLabelText("Email"), { target: { value: "a@b.vn" } });
  fireEvent.change(screen.getByLabelText("Mật khẩu"), { target: { value: "secret123" } });
  fireEvent.click(screen.getByRole("button", { name: "Đăng nhập" }));
}

it("logs in and lands on the dashboard", async () => {
  const { transport, logins } = loginTransport(true);
  const { router } = renderAdmin("/admin/login", transport);
  await fillAndSubmit();
  expect(await screen.findByRole("heading", { name: "Dashboard" })).toBeInTheDocument();
  expect(logins).toEqual([{ email: "a@b.vn", password: "secret123" }]);
  expect(router.state.location.pathname).toBe("/");
});

it("shows the server message for a wrong password", async () => {
  const { transport } = loginTransport(false);
  const { router } = renderAdmin("/admin/login", transport);
  await fillAndSubmit();
  expect(await screen.findByRole("alert")).toHaveTextContent("Email hoặc mật khẩu không đúng.");
  await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
});

it("shows the server message when the account is not staff", async () => {
  const transport = createRouterTransport(({ service }) => {
    service(AccountService, {
      getMe: () => {
        throw new ConnectError("Bạn cần đăng nhập", Code.Unauthenticated);
      },
    });
    service(AuthService, {
      login: () => {
        throw new ConnectError("Tài khoản không có quyền quản trị.", Code.PermissionDenied);
      },
    });
  });
  const { router } = renderAdmin("/admin/login", transport);
  await fillAndSubmit();
  expect(await screen.findByRole("alert")).toHaveTextContent("Tài khoản không có quyền quản trị.");
  await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
});
