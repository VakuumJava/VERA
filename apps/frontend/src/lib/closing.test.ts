import { expect, test, vi } from "vitest";
import { askBeforeClosing, handleClose } from "./closing";

test("the window closes unless a view has something to ask", () => {
  const event = { preventDefault: vi.fn() };
  handleClose(event);
  expect(event.preventDefault).not.toHaveBeenCalled();

  const first = vi.fn();
  const second = vi.fn();
  const forgetFirst = askBeforeClosing(first);
  const forgetSecond = askBeforeClosing(second);
  // A view that is already gone does not silence the next one.
  forgetFirst();
  handleClose(event);
  expect(event.preventDefault).toHaveBeenCalledOnce();
  expect(first).not.toHaveBeenCalled();
  expect(second).toHaveBeenCalledOnce();

  forgetSecond();
  handleClose(event);
  expect(event.preventDefault).toHaveBeenCalledOnce();
});
