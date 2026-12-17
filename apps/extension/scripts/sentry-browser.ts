// Plasmo bundles the whole browser SDK, including its remote integration loader.
// Tree-shake this entry with Bun before Plasmo packages the four extension contexts.
export { captureException, init, setTag, withScope } from '@sentry/browser';
