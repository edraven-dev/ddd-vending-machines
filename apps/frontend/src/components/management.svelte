<script lang="ts">
  import axios from 'axios';
  import { failureFrom } from '../utils/actions';
  axios.defaults.baseURL = `/api`;

  // oxlint-disable-next-line typescript/no-explicit-any
  let { headOffice }: { headOffice: any } = $props();

  let atm = $state<any>(); // oxlint-disable-line typescript/no-explicit-any
  let snackMachine = $state<{
    moneyInside: { amount: string };
    slots: { position: number; snackPile: { quantity: number } }[];
  }>();

  const getHeadOffice = async (): Promise<void> => {
    const response = await axios.get(`/management/${headOffice.id}`);
    headOffice = response.data;
  };

  const getAtm = async (): Promise<void> => {
    resetData();
    const response = await axios.get(`/atm/${headOffice.atmIds[0]}`);
    atm = response.data;
  };

  const getSnackMachine = async (): Promise<void> => {
    resetData();
    const response = await axios.get(`/snack-machine/${headOffice.snackMachineIds[0]}`);
    snackMachine = response.data;
  };

  const resetData = (): void => {
    atm = undefined;
    snackMachine = undefined;
  };

  // A failed move may have taken the cash already, so both moves load the amounts again after an error too
  const loadCashToAtm = async (): Promise<void> => {
    await axios.post(`management/${headOffice.id}/load-cash-to-atm/${headOffice.atmIds[0]}`).catch(failureFrom);
    await Promise.all([getAtm(), getHeadOffice()]);
  };

  const unloadCashFromSnackMachine = async (): Promise<void> => {
    await axios
      .post(`management/${headOffice.id}/unload-cash-from-snack-machine/${headOffice.snackMachineIds[0]}`)
      .catch(failureFrom);
    await Promise.all([getSnackMachine(), getHeadOffice()]);
  };

  const loadSnacks = async (position: number): Promise<void> => {
    await axios.patch(`snack-machine/${headOffice.snackMachineIds[0]}/load-snacks`, { position, quantity: 10 });
    await getSnackMachine();
  };
</script>

<main>
  <div class="card bg-gray-800 p-4 rounded-lg">
    <div class="flex flex-col items-center">
      <div class="mb-10">
        <div class="grid grid-cols-2 gap-4 mb-4">
          <div class="bg-gray-700 p-2 rounded-md">
            <p class="text-white text-center">Balance</p>
            <p class="text-white text-xl font-bold text-center">{headOffice.balance.amount}</p>
          </div>
          <div class="bg-gray-700 p-2 rounded-md">
            <p class="text-white text-center">Cash</p>
            <p class="text-white text-xl font-bold text-center">{headOffice.cash.amount}</p>
          </div>
        </div>
      </div>
      <div class="mb-4 w-full flex space-x-4">
        <div class="w-1/2">
          <h2 class="text-lg font-bold text-white mb-2">ATMs</h2>
          <ul class="bg-gray-700 p-2 rounded-md text-white divide-y divide-gray-600">
            <li>
              <button
                tabindex="0"
                class="w-full text-left focus:outline-none focus:bg-gray-600 p-2 rounded-md"
                onclick={() => getAtm().catch(failureFrom)}
              >
                ATM 1
              </button>
            </li>
            <li class="cursor-not-allowed">
              <button
                tabindex="0"
                disabled
                class="w-full text-left focus:outline-none focus:bg-gray-600 p-2 rounded-md disabled:pointer-events-none disabled:opacity-50"
              >
                Add ATM...
              </button>
            </li>
          </ul>
        </div>
        <div class="w-1/2">
          <h2 class="text-lg font-bold text-white mb-2">Snack Machines</h2>
          <ul class="bg-gray-700 p-2 rounded-md text-white divide-y divide-gray-600">
            <li>
              <button
                tabindex="0"
                class="w-full text-left focus:outline-none focus:bg-gray-600 p-2 rounded-md"
                onclick={() => getSnackMachine().catch(failureFrom)}
              >
                Snack Machine 1
              </button>
            </li>
            <li class="cursor-not-allowed">
              <button
                tabindex="0"
                disabled
                class="w-full cursor-not-allowed text-left focus:outline-none focus:bg-gray-600 p-2 rounded-md disabled:pointer-events-none disabled:opacity-50"
              >
                Add Snack Machine...
              </button>
            </li>
          </ul>
        </div>
      </div>
      <div class="mb-4 w-full">
        <h2 class="text-lg font-bold text-white mb-2">Machine Info</h2>
        <div class="bg-gray-700 p-2 rounded-md text-white">
          {#if !atm && !snackMachine}
            <p class="text-slate-400">Select a machine to view info...</p>
          {:else if atm}
            <table class="w-full text-left">
              <thead>
                <tr>
                  <th class="text-white">Name</th>
                  <th class="text-white">Money Inside</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>ATM 1</td>
                  <td>{atm.moneyInside.amount}</td>
                </tr>
              </tbody>
            </table>
            <hr class="my-4 bg-gray-600 border-gray-600" />
            <div class="flex space-x-2 mt-2">
              <a href="/atm" class="primary-btn w-1/2">Go to ATM</a>
              <button class="primary-btn w-1/2" onclick={() => loadCashToAtm().catch(failureFrom)}>Load cash</button>
            </div>
          {:else if snackMachine}
            <table class="w-full text-left">
              <thead>
                <tr>
                  <th class="text-white">Name</th>
                  <th class="text-white">Money Inside</th>
                  <th class="text-white">Slot #1 quantity</th>
                  <th class="text-white">Slot #2 quantity</th>
                  <th class="text-white">Slot #3 quantity</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Snack Machine 1</td>
                  <td>{snackMachine.moneyInside.amount}</td>
                  <td>{snackMachine.slots.find((slot) => slot.position === 1)?.snackPile.quantity}</td>
                  <td>{snackMachine.slots.find((slot) => slot.position === 2)?.snackPile.quantity}</td>
                  <td>{snackMachine.slots.find((slot) => slot.position === 3)?.snackPile.quantity}</td>
                </tr>
              </tbody>
            </table>
            <hr class="my-4 bg-gray-600 border-gray-600" />
            <div class="flex space-x-2 mt-2">
              <a href="/snack-machine" class="primary-btn w-1/5">Go to Snack Machine</a>
              <button class="primary-btn w-1/5" onclick={() => unloadCashFromSnackMachine().catch(failureFrom)}>
                Unload cash
              </button>
              <button class="primary-btn w-1/5" onclick={() => loadSnacks(1).catch(failureFrom)}>
                Load snacks into slot #1
              </button>
              <button class="primary-btn w-1/5" onclick={() => loadSnacks(2).catch(failureFrom)}>
                Load snacks into slot #2
              </button>
              <button class="primary-btn w-1/5" onclick={() => loadSnacks(3).catch(failureFrom)}>
                Load snacks into slot #3
              </button>
            </div>
          {/if}
        </div>
      </div>
    </div>
  </div>
</main>
